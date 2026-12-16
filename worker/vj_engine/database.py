from __future__ import annotations

import sqlite3
import json
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path


SCHEMA_VERSION = 8
LOCAL_PROVIDER_ID = "local-folder"
YOUTUBE_PROVIDER_ID = "youtube"
PEXELS_PROVIDER_ID = "pexels"
PIXABAY_PROVIDER_ID = "pixabay"
UPLOADS_PROVIDER_ID = "uploads"
AI_GOOGLE_PROVIDER_ID = "ai-google"


def connect_database(database_path: Path | str) -> sqlite3.Connection:
    path = Path(database_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=30.0)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA busy_timeout = 30000")
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA journal_mode = WAL")
    connection.execute("PRAGMA synchronous = NORMAL")
    return connection


@contextmanager
def database_session(database_path: Path | str) -> Iterator[sqlite3.Connection]:
    connection = connect_database(database_path)

    try:
        migrate_database(connection)
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def migrate_database(connection: sqlite3.Connection) -> None:
    connection.executescript(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS providers (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          kind TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          config_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS assets (
          id TEXT PRIMARY KEY,
          source_hash TEXT NOT NULL UNIQUE,
          source_path TEXT NOT NULL,
          provider_id TEXT NOT NULL REFERENCES providers(id),
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          error_message TEXT,
          duration_seconds REAL NOT NULL DEFAULT 0,
          width INTEGER NOT NULL DEFAULT 0,
          height INTEGER NOT NULL DEFAULT 0,
          fps REAL NOT NULL DEFAULT 0,
          video_codec TEXT,
          audio_codec TEXT,
          container TEXT,
          brightness REAL NOT NULL DEFAULT 0,
          motion REAL NOT NULL DEFAULT 0,
          score REAL NOT NULL DEFAULT 0,
          quality_score REAL NOT NULL DEFAULT 0,
          analysis_version INTEGER NOT NULL DEFAULT 0,
          analyzed_at TEXT,
          fingerprint TEXT,
          duplicate_of TEXT REFERENCES assets(id) ON DELETE SET NULL,
          folder_id TEXT,
          proxy_path TEXT,
          poster_path TEXT,
          thumbnail_path TEXT,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status);
        CREATE INDEX IF NOT EXISTS idx_assets_provider ON assets(provider_id);
        CREATE TABLE IF NOT EXISTS library_folders (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS asset_analysis (
          asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
          version INTEGER NOT NULL,
          status TEXT NOT NULL,
          quality_score REAL NOT NULL DEFAULT 0,
          loopability_score REAL NOT NULL DEFAULT 0,
          colorfulness REAL NOT NULL DEFAULT 0,
          contrast REAL NOT NULL DEFAULT 0,
          edge_density REAL NOT NULL DEFAULT 0,
          text_risk REAL NOT NULL DEFAULT 0,
          watermark_risk REAL NOT NULL DEFAULT 0,
          tags_json TEXT NOT NULL DEFAULT '[]',
          flags_json TEXT NOT NULL DEFAULT '[]',
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_asset_analysis_quality
          ON asset_analysis(quality_score);

        CREATE TABLE IF NOT EXISTS downloads (
          id TEXT PRIMARY KEY,
          asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
          provider_id TEXT NOT NULL REFERENCES providers(id),
          source_url TEXT NOT NULL,
          status TEXT NOT NULL,
          error_message TEXT,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_downloads_provider_source_url
          ON downloads(provider_id, source_url);

        CREATE TABLE IF NOT EXISTS provider_blocklist (
          id TEXT PRIMARY KEY,
          provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          value TEXT NOT NULL,
          reason TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(provider_id, kind, value)
        );

        CREATE INDEX IF NOT EXISTS idx_provider_blocklist_provider
          ON provider_blocklist(provider_id);

        CREATE TABLE IF NOT EXISTS provider_candidates (
          id TEXT PRIMARY KEY,
          provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
          external_id TEXT NOT NULL,
          title TEXT NOT NULL,
          url TEXT NOT NULL,
          status TEXT NOT NULL,
          score REAL NOT NULL DEFAULT 0,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(provider_id, external_id)
        );

        CREATE INDEX IF NOT EXISTS idx_provider_candidates_status
          ON provider_candidates(status);

        CREATE TABLE IF NOT EXISTS curator_runs (
          id TEXT PRIMARY KEY,
          style TEXT NOT NULL,
          status TEXT NOT NULL,
          summary_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          completed_at TEXT
        );

        CREATE TABLE IF NOT EXISTS segments (
          id TEXT PRIMARY KEY,
          asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
          start_seconds REAL NOT NULL,
          end_seconds REAL NOT NULL,
          duration_seconds REAL NOT NULL,
          kind TEXT NOT NULL,
          score REAL NOT NULL DEFAULT 0,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_segments_asset ON segments(asset_id);
        CREATE INDEX IF NOT EXISTS idx_segments_score ON segments(score);

        CREATE TABLE IF NOT EXISTS tags (
          id TEXT PRIMARY KEY,
          label TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS asset_tags (
          asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
          tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
          PRIMARY KEY (asset_id, tag_id)
        );

        CREATE TABLE IF NOT EXISTS canonical_tracks (
          id TEXT PRIMARY KEY,
          canonical_key TEXT NOT NULL UNIQUE,
          recording_mbid TEXT,
          isrcs_json TEXT NOT NULL DEFAULT '[]',
          title TEXT NOT NULL,
          artist TEXT NOT NULL,
          album TEXT,
          duration_ms INTEGER,
          original_year INTEGER,
          metadata_provenance_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS track_identifiers (
          canonical_track_id TEXT NOT NULL REFERENCES canonical_tracks(id) ON DELETE CASCADE,
          provider TEXT NOT NULL,
          identifier_type TEXT NOT NULL,
          value TEXT NOT NULL,
          PRIMARY KEY (provider, identifier_type, value)
        );

        CREATE INDEX IF NOT EXISTS idx_track_identifiers_track
          ON track_identifiers(canonical_track_id);

        CREATE TABLE IF NOT EXISTS visual_asset_links (
          canonical_track_id TEXT NOT NULL REFERENCES canonical_tracks(id) ON DELETE CASCADE,
          asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
          source TEXT NOT NULL,
          match_score REAL NOT NULL DEFAULT 1,
          created_from TEXT,
          context_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (canonical_track_id, asset_id, source)
        );

        CREATE INDEX IF NOT EXISTS idx_visual_asset_links_track
          ON visual_asset_links(canonical_track_id, match_score DESC);
        CREATE INDEX IF NOT EXISTS idx_visual_asset_links_asset
          ON visual_asset_links(asset_id);

        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY,
          type TEXT NOT NULL,
          status TEXT NOT NULL,
          asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
          payload_json TEXT NOT NULL DEFAULT '{}',
          error_message TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          completed_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
        CREATE INDEX IF NOT EXISTS idx_jobs_asset ON jobs(asset_id);
        """
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO providers (id, name, kind, enabled)
        VALUES (?, ?, ?, 1)
        """,
        (LOCAL_PROVIDER_ID, "Local Folder", "local"),
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO providers (id, name, kind, enabled, config_json)
        VALUES (?, ?, ?, 0, ?)
        """,
        (
            YOUTUBE_PROVIDER_ID,
            "YouTube",
            "youtube",
            json.dumps({"tool": "yt-dlp", "isolated": True}, sort_keys=True),
        ),
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO providers (id, name, kind, enabled, config_json)
        VALUES (?, ?, ?, 0, ?)
        """,
        (
            PEXELS_PROVIDER_ID,
            "Pexels",
            "pexels",
            json.dumps({"api_key_env": "PEXELS_API_KEY"}, sort_keys=True),
        ),
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO providers (id, name, kind, enabled, config_json)
        VALUES (?, ?, ?, 0, ?)
        """,
        (
            PIXABAY_PROVIDER_ID,
            "Pixabay",
            "pixabay",
            json.dumps(
                {
                    "api_key_env": "PIXABAY_API_KEY",
                    "api_key_env_aliases": ["PEXABAY_API_KEY"],
                },
                sort_keys=True,
            ),
        ),
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO providers (id, name, kind, enabled, config_json)
        VALUES (?, ?, ?, 1, ?)
        """,
        (
            UPLOADS_PROVIDER_ID,
            "Uploads",
            "upload",
            json.dumps({"local": True}, sort_keys=True),
        ),
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO providers (id, name, kind, enabled, config_json)
        VALUES (?, ?, ?, 0, ?)
        """,
        (
            AI_GOOGLE_PROVIDER_ID,
            "Google AI Video",
            "ai-video",
            json.dumps(
                {
                    "api_key_env": "GEMINI_API_KEY",
                    "default_model": "gemini-omni-flash-preview",
                },
                sort_keys=True,
            ),
        ),
    )
    ensure_column(connection, "assets", "fingerprint", "TEXT")
    ensure_column(
        connection,
        "assets",
        "duplicate_of",
        "TEXT REFERENCES assets(id) ON DELETE SET NULL",
    )
    ensure_column(connection, "assets", "folder_id", "TEXT")
    ensure_column(connection, "assets", "quality_score", "REAL NOT NULL DEFAULT 0")
    ensure_column(connection, "assets", "analysis_version", "INTEGER NOT NULL DEFAULT 0")
    ensure_column(connection, "assets", "analyzed_at", "TEXT")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_assets_fingerprint ON assets(fingerprint)")
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_assets_quality_score ON assets(quality_score)"
    )
    connection.execute("CREATE INDEX IF NOT EXISTS idx_assets_folder_id ON assets(folder_id)")
    migrate_legacy_track_links(connection)
    connection.execute(
        "INSERT OR IGNORE INTO schema_migrations (version) VALUES (?)",
        (SCHEMA_VERSION,),
    )


def ensure_column(
    connection: sqlite3.Connection,
    table_name: str,
    column_name: str,
    column_definition: str,
) -> None:
    columns = {
        row["name"]
        for row in connection.execute(f"PRAGMA table_info({table_name})").fetchall()
    }

    if column_name not in columns:
        connection.execute(
            f"ALTER TABLE {table_name} ADD COLUMN {column_name} {column_definition}"
        )


def migrate_legacy_track_links(connection: sqlite3.Connection) -> None:
    table = connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'track_clip_links'"
    ).fetchone()
    if not table:
        return

    expected_links = connection.execute(
        "SELECT count(*) AS count FROM track_clip_links"
    ).fetchone()["count"]
    expected_tracks = connection.execute(
        "SELECT count(DISTINCT track_id) AS count FROM track_clip_links"
    ).fetchone()["count"]

    connection.execute(
        """
        INSERT OR IGNORE INTO canonical_tracks (id, canonical_key, title, artist)
          SELECT 'legacy:' || track_id, 'legacy:' || track_id, track_id, ''
          FROM track_clip_links GROUP BY track_id
        """
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO track_identifiers (
          canonical_track_id, provider, identifier_type, value
        ) SELECT 'legacy:' || track_id, 'legacy', 'track-id', track_id
          FROM track_clip_links GROUP BY track_id
        """
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO visual_asset_links (
          canonical_track_id, asset_id, source, match_score, created_from,
          context_json, created_at, updated_at
        ) SELECT 'legacy:' || track_id, asset_id, source, match_score,
          created_from, context_json, created_at, updated_at
          FROM track_clip_links
        """
    )

    migrated_links = connection.execute(
        """
        SELECT count(*) AS count
        FROM track_clip_links AS legacy
        JOIN visual_asset_links AS links
          ON links.canonical_track_id = 'legacy:' || legacy.track_id
         AND links.asset_id = legacy.asset_id
         AND links.source = legacy.source
        """
    ).fetchone()["count"]
    migrated_tracks = connection.execute(
        """
        SELECT count(DISTINCT legacy.track_id) AS count
        FROM track_clip_links AS legacy
        JOIN track_identifiers AS identifiers
          ON identifiers.canonical_track_id = 'legacy:' || legacy.track_id
         AND identifiers.provider = 'legacy'
         AND identifiers.identifier_type = 'track-id'
         AND identifiers.value = legacy.track_id
        """
    ).fetchone()["count"]
    if migrated_links != expected_links or migrated_tracks != expected_tracks:
        raise RuntimeError("track_link_migration_incomplete")

    connection.execute("DROP TABLE track_clip_links")
