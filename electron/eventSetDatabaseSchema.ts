import { DatabaseSync } from "./sqliteDatabase";

export function ensureEventSetSchema(database: DatabaseSync): void {
  database.exec(EVENT_SET_SCHEMA_SQL);
  ensureEventSetColumns(database);
}

const EVENT_SET_SCHEMA_SQL = `
    CREATE TABLE IF NOT EXISTS canonical_tracks (
      id TEXT PRIMARY KEY, canonical_key TEXT NOT NULL UNIQUE,
      recording_mbid TEXT, isrcs_json TEXT NOT NULL DEFAULT '[]',
      title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT,
      duration_ms INTEGER, original_year INTEGER,
      metadata_provenance_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS track_identifiers (
      canonical_track_id TEXT NOT NULL REFERENCES canonical_tracks(id) ON DELETE CASCADE,
      provider TEXT NOT NULL, identifier_type TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY (provider, identifier_type, value)
    );
    CREATE INDEX IF NOT EXISTS idx_track_identifiers_track
      ON track_identifiers(canonical_track_id);
    CREATE TABLE IF NOT EXISTS event_sets_local (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, vj_brief TEXT NOT NULL DEFAULT '',
      latest_version_id TEXT NOT NULL, latest_version_number INTEGER NOT NULL,
      synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS event_set_versions_local (
      id TEXT PRIMARY KEY, event_set_id TEXT NOT NULL REFERENCES event_sets_local(id),
      version_number INTEGER NOT NULL, content_hash TEXT NOT NULL,
      source_type TEXT NOT NULL, source_ref_id TEXT, vj_brief TEXT NOT NULL DEFAULT '',
      track_count INTEGER NOT NULL, published_at TEXT, etag TEXT,
      synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(event_set_id, version_number)
    );
    CREATE TABLE IF NOT EXISTS event_set_tracks_local (
      id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES event_set_versions_local(id),
      canonical_track_id TEXT NOT NULL REFERENCES canonical_tracks(id),
      position INTEGER NOT NULL, provider_refs_json TEXT NOT NULL DEFAULT '{}',
      UNIQUE(version_id, position), UNIQUE(version_id, canonical_track_id)
    );
    CREATE TABLE IF NOT EXISTS visual_asset_links (
      canonical_track_id TEXT NOT NULL REFERENCES canonical_tracks(id) ON DELETE CASCADE,
      asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      source TEXT NOT NULL, match_score REAL NOT NULL DEFAULT 1,
      created_from TEXT, context_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (canonical_track_id, asset_id, source)
    );
    CREATE INDEX IF NOT EXISTS idx_visual_asset_links_track
      ON visual_asset_links(canonical_track_id, match_score DESC);
    CREATE TABLE IF NOT EXISTS event_set_runtime_state (
      id INTEGER PRIMARY KEY CHECK(id = 1), active_event_set_id TEXT,
      active_version_id TEXT, manual_position INTEGER NOT NULL DEFAULT 0,
      mode TEXT NOT NULL DEFAULT 'manual', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT OR IGNORE INTO event_set_runtime_state (id) VALUES (1);
    CREATE TABLE IF NOT EXISTS event_set_preparation_jobs (
      id TEXT PRIMARY KEY, event_set_id TEXT NOT NULL, version_id TEXT NOT NULL,
      status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
      config_json TEXT NOT NULL DEFAULT '{}', error_code TEXT,
      cancel_requested INTEGER NOT NULL DEFAULT 0,
      pool_attempts INTEGER NOT NULL DEFAULT 0,
      pool_run_id TEXT, pool_error_code TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_event_set_preparation_jobs_status
      ON event_set_preparation_jobs(status, updated_at);
    CREATE TABLE IF NOT EXISTS event_set_preparation_tasks (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES event_set_preparation_jobs(id) ON DELETE CASCADE,
      event_set_track_id TEXT NOT NULL REFERENCES event_set_tracks_local(id),
      status TEXT NOT NULL, linked_visual_count INTEGER NOT NULL DEFAULT 0,
      target_visual_count INTEGER NOT NULL DEFAULT 2,
      source_kinds_json TEXT NOT NULL DEFAULT '[]', error_code TEXT,
      attempts INTEGER NOT NULL DEFAULT 0, discovery_run_id TEXT,
      ai_run_id TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(job_id, event_set_track_id)
    );
    CREATE TABLE IF NOT EXISTS event_set_pool_assets (
      version_id TEXT NOT NULL REFERENCES event_set_versions_local(id),
      asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      source TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (version_id, asset_id)
    );
`;

export function migrateLegacyTrackLinks(database: DatabaseSync): void {
  const table = database
    .prepare(
      `SELECT 1 FROM sqlite_master
       WHERE type = 'table' AND name = 'track_clip_links'`,
    )
    .get();
  if (!table) return;
  const before = Number(
    (
      database
        .prepare("SELECT count(*) AS count FROM track_clip_links")
        .get() as { count: number }
    ).count,
  );
  database.exec(`
    INSERT OR IGNORE INTO canonical_tracks (id, canonical_key, title, artist)
      SELECT 'legacy:' || track_id, 'legacy:' || track_id, track_id, ''
      FROM track_clip_links GROUP BY track_id;
    INSERT OR IGNORE INTO track_identifiers (
      canonical_track_id, provider, identifier_type, value
    ) SELECT 'legacy:' || track_id, 'legacy', 'track-id', track_id
      FROM track_clip_links GROUP BY track_id;
    INSERT OR IGNORE INTO visual_asset_links (
      canonical_track_id, asset_id, source, match_score, created_from,
      context_json, created_at, updated_at
    ) SELECT 'legacy:' || track_id, asset_id, source, match_score,
      created_from, context_json, created_at, updated_at FROM track_clip_links;
  `);
  const migrated = Number(
    (
      database
        .prepare(
          `SELECT count(*) AS count FROM visual_asset_links
           WHERE canonical_track_id LIKE 'legacy:%'`,
        )
        .get() as { count: number }
    ).count,
  );
  if (migrated < before) throw new Error("track_link_migration_incomplete");
  database.exec("DROP TABLE track_clip_links");
}

function ensureEventSetColumns(database: DatabaseSync): void {
  const versionColumns = tableColumns(database, "event_set_versions_local");
  if (!versionColumns.has("etag")) {
    database.exec("ALTER TABLE event_set_versions_local ADD COLUMN etag TEXT");
  }
  const taskColumns = tableColumns(database, "event_set_preparation_tasks");
  if (!taskColumns.has("discovery_run_id")) {
    database.exec(
      "ALTER TABLE event_set_preparation_tasks ADD COLUMN discovery_run_id TEXT",
    );
  }
  if (!taskColumns.has("ai_run_id")) {
    database.exec(
      "ALTER TABLE event_set_preparation_tasks ADD COLUMN ai_run_id TEXT",
    );
  }
  const jobColumns = tableColumns(database, "event_set_preparation_jobs");
  if (!jobColumns.has("pool_attempts")) {
    database.exec(
      "ALTER TABLE event_set_preparation_jobs ADD COLUMN pool_attempts INTEGER NOT NULL DEFAULT 0",
    );
  }
  if (!jobColumns.has("pool_run_id")) {
    database.exec(
      "ALTER TABLE event_set_preparation_jobs ADD COLUMN pool_run_id TEXT",
    );
  }
  if (!jobColumns.has("pool_error_code")) {
    database.exec(
      "ALTER TABLE event_set_preparation_jobs ADD COLUMN pool_error_code TEXT",
    );
  }
}

function tableColumns(database: DatabaseSync, table: string): Set<string> {
  return new Set(
    (
      database.prepare(`PRAGMA table_info(${table})`).all() as Array<{
        name: string;
      }>
    ).map((column) => column.name),
  );
}
