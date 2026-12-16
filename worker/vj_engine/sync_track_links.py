from __future__ import annotations

import json
import re
import sqlite3
from collections.abc import Mapping
from typing import Any

from .sync_utils import sanitize_json, sanitize_value


SOURCE_PATTERN = re.compile(r"[^a-zA-Z0-9:_-]+")


def load_asset_track_links(
    connection: sqlite3.Connection,
    asset_id: str,
) -> list[dict[str, Any]]:
    if not table_exists(connection, "visual_asset_links"):
        return []

    rows = connection.execute(
        """
        SELECT
          links.canonical_track_id,
          links.source,
          links.match_score,
          links.created_from,
          links.context_json,
          canonical.canonical_key,
          canonical.recording_mbid,
          canonical.isrcs_json,
          canonical.title,
          canonical.artist,
          canonical.album,
          canonical.duration_ms,
          canonical.original_year,
          canonical.metadata_provenance_json
        FROM visual_asset_links AS links
        JOIN canonical_tracks AS canonical
          ON canonical.id = links.canonical_track_id
        WHERE links.asset_id = ?
        ORDER BY links.canonical_track_id, links.source
        """,
        (asset_id,),
    ).fetchall()

    result: list[dict[str, Any]] = []
    for row in rows:
        identifiers = [
            {
                "provider": str(identifier["provider"]),
                "identifier_type": str(identifier["identifier_type"]),
                "value": str(identifier["value"]),
            }
            for identifier in connection.execute(
                """
                SELECT provider, identifier_type, value
                FROM track_identifiers
                WHERE canonical_track_id = ?
                ORDER BY provider, identifier_type, value
                """,
                (row["canonical_track_id"],),
            ).fetchall()
        ]
        result.append(
            {
                "canonical_track": {
                    "id": str(row["canonical_track_id"]),
                    "canonical_key": str(row["canonical_key"]),
                    "recording_mbid": row["recording_mbid"],
                    "isrcs": sanitize_json(row["isrcs_json"]),
                    "title": str(row["title"]),
                    "artist": str(row["artist"]),
                    "album": row["album"],
                    "duration_ms": row["duration_ms"],
                    "original_year": row["original_year"],
                    "metadata_provenance": sanitize_json(
                        row["metadata_provenance_json"]
                    ),
                    "identifiers": identifiers,
                },
                "source": str(row["source"]),
                "match_score": float(row["match_score"]),
                "created_from": row["created_from"],
                "context": sanitize_json(row["context_json"]),
            }
        )

    return result


def replace_imported_track_links(
    connection: sqlite3.Connection,
    *,
    asset: Mapping[str, Any],
    target_asset_id: str,
    manifest: Mapping[str, Any],
) -> int:
    if int(manifest.get("schema_version") or 1) < 2:
        return 0
    raw_links = asset.get("track_links")
    if not isinstance(raw_links, list):
        return 0

    connection.execute(
        "DELETE FROM visual_asset_links WHERE asset_id = ? AND source LIKE 'bundle:%'",
        (target_asset_id,),
    )
    imported = 0
    for raw_link in raw_links[:100]:
        if not isinstance(raw_link, Mapping):
            continue
        raw_track = raw_link.get("canonical_track")
        if not isinstance(raw_track, Mapping):
            continue
        canonical_track_id = upsert_imported_canonical_track(connection, raw_track)
        if not canonical_track_id:
            continue
        source = bundle_source(raw_link.get("source"))
        context = raw_link.get("context")
        context_json = json.dumps(
            sanitize_value(context if isinstance(context, Mapping) else {}),
            sort_keys=True,
        )
        score = bounded_score(raw_link.get("match_score"))
        created_from = clean_optional_text(raw_link.get("created_from"), 300)
        if not created_from:
            created_from = f"bundle:{clean_optional_text(manifest.get('bundle_id'), 120)}"
        connection.execute(
            """
            INSERT INTO visual_asset_links (
              canonical_track_id, asset_id, source, match_score,
              created_from, context_json, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(canonical_track_id, asset_id, source) DO UPDATE SET
              match_score = excluded.match_score,
              created_from = excluded.created_from,
              context_json = excluded.context_json,
              updated_at = CURRENT_TIMESTAMP
            """,
            (
                canonical_track_id,
                target_asset_id,
                source,
                score,
                created_from,
                context_json,
            ),
        )
        imported += 1

    bump_track_link_revision(connection, target_asset_id)
    return imported


def upsert_imported_canonical_track(
    connection: sqlite3.Connection,
    track: Mapping[str, Any],
) -> str | None:
    track_id = clean_track_id(track.get("id"))
    canonical_key = clean_optional_text(track.get("canonical_key"), 200)
    title = clean_optional_text(track.get("title"), 300)
    artist = clean_optional_text(track.get("artist"), 300)
    if not track_id or not canonical_key or not title:
        return None

    by_key = connection.execute(
        "SELECT id FROM canonical_tracks WHERE canonical_key = ? LIMIT 1",
        (canonical_key,),
    ).fetchone()
    target_id = str(by_key["id"]) if by_key else track_id
    connection.execute(
        """
        INSERT INTO canonical_tracks (
          id, canonical_key, recording_mbid, isrcs_json,
          title, artist, album, duration_ms, original_year,
          metadata_provenance_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
          recording_mbid = excluded.recording_mbid,
          isrcs_json = excluded.isrcs_json,
          title = excluded.title,
          artist = excluded.artist,
          album = excluded.album,
          duration_ms = excluded.duration_ms,
          original_year = excluded.original_year,
          metadata_provenance_json = excluded.metadata_provenance_json,
          updated_at = CURRENT_TIMESTAMP
        """,
        (
            target_id,
            canonical_key,
            clean_optional_text(track.get("recording_mbid"), 80) or None,
            json.dumps(sanitize_value(track.get("isrcs") or []), sort_keys=True),
            title,
            artist,
            clean_optional_text(track.get("album"), 300) or None,
            clean_optional_int(track.get("duration_ms")),
            clean_optional_int(track.get("original_year")),
            json.dumps(
                sanitize_value(track.get("metadata_provenance") or []),
                sort_keys=True,
            ),
        ),
    )

    identifiers = track.get("identifiers")
    if isinstance(identifiers, list):
        for raw_identifier in identifiers[:100]:
            if not isinstance(raw_identifier, Mapping):
                continue
            provider = clean_source(raw_identifier.get("provider"), 80)
            identifier_type = clean_source(
                raw_identifier.get("identifier_type"), 80
            )
            value = clean_track_id(raw_identifier.get("value"))
            if not provider or not identifier_type or not value:
                continue
            connection.execute(
                """
                INSERT OR IGNORE INTO track_identifiers (
                  canonical_track_id, provider, identifier_type, value
                ) VALUES (?, ?, ?, ?)
                """,
                (target_id, provider, identifier_type, value),
            )
    return target_id


def bump_track_link_revision(connection: sqlite3.Connection, asset_id: str) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS visual_asset_link_revisions (
          asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    connection.execute(
        """
        INSERT INTO visual_asset_link_revisions (asset_id, revision, updated_at)
        VALUES (?, 1, CURRENT_TIMESTAMP)
        ON CONFLICT(asset_id) DO UPDATE SET
          revision = visual_asset_link_revisions.revision + 1,
          updated_at = CURRENT_TIMESTAMP
        """,
        (asset_id,),
    )


def bundle_source(value: Any) -> str:
    source = clean_source(value, 80) or "unknown"
    return f"bundle:{source}"[:96]


def bounded_score(value: Any) -> float:
    try:
        score = float(value)
    except (TypeError, ValueError):
        return 1.0
    return max(0.0, min(100.0, score))


def clean_track_id(value: Any) -> str | None:
    text = clean_optional_text(value, 160)
    return text if re.fullmatch(r"[a-zA-Z0-9:_-]{2,160}", text) else None


def clean_source(value: Any, limit: int) -> str:
    text = clean_optional_text(value, limit)
    return SOURCE_PATTERN.sub("-", text).strip("-")[:limit]


def clean_optional_text(value: Any, limit: int) -> str:
    return str(value or "").replace("\x00", " ").strip()[:limit]


def clean_optional_int(value: Any) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def table_exists(connection: sqlite3.Connection, table_name: str) -> bool:
    row = connection.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table_name,),
    ).fetchone()
    return row is not None
