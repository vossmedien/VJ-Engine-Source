import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import type {
  EventSetSummary,
  EventSetVersion,
  SpotifyLiveStatus,
} from "./eventSetContracts";
import {
  eventSetIdsMissingFrom,
  removeLocalEventSets,
} from "./eventSetDatabaseReconciliation";
import {
  ensureEventSetSchema,
  migrateLegacyTrackLinks,
} from "./eventSetDatabaseSchema";
import { saveEventSetSnapshot } from "./eventSetDatabaseWrites";
import { createVerifiedSqliteMigrationBackup } from "./sqliteMigrationBackup";
import type { EventSetLocalStore } from "./eventSetApplicationContracts";
import type {
  LocalEventSetState,
  LocalEventSetSummary,
} from "./eventSetDomain";

const FEATURE_MIGRATION = "event-sets-v1";

export class EventSetDatabase implements EventSetLocalStore {
  private readonly databasePath: string;

  constructor(private readonly runtimeRoot: string) {
    this.databasePath = path.join(path.resolve(runtimeRoot), "library.sqlite3");
    fs.mkdirSync(path.dirname(this.databasePath), { recursive: true });
    this.migrate();
  }

  save(
    summary: EventSetSummary,
    version: EventSetVersion,
    etag?: string | null,
  ): void {
    const database = this.open();
    try {
      database.exec("BEGIN IMMEDIATE");
      saveEventSetSnapshot(database, summary, version, etag);
      database.exec("COMMIT");
    } catch (error) {
      try {
        database.exec("ROLLBACK");
      } catch {
        // The transaction may have failed before BEGIN completed.
      }
      throw error;
    } finally {
      database.close();
    }
  }

  list(): LocalEventSetSummary[] {
    const database = this.open();
    try {
      return database
        .prepare(
          `
        SELECT
          sets.id,
          sets.title,
          state.active_version_id,
          sets.latest_version_id,
          sets.latest_version_number,
          versions.track_count,
          versions.content_hash,
          sets.synced_at
        FROM event_sets_local AS sets
        JOIN event_set_versions_local AS versions
          ON versions.id = sets.latest_version_id
        LEFT JOIN event_set_runtime_state AS state ON state.id = 1
        ORDER BY sets.synced_at DESC
      `,
        )
        .all()
        .map((row) => localSummary(row as Record<string, unknown>));
    } finally {
      database.close();
    }
  }

  eventSetIdsMissingFrom(publishedIds: string[]): string[] {
    const database = this.open();
    try {
      return eventSetIdsMissingFrom(database, publishedIds);
    } finally {
      database.close();
    }
  }

  removeEventSets(eventSetIds: string[]): void {
    const database = this.open();
    try {
      removeLocalEventSets(database, eventSetIds);
    } finally {
      database.close();
    }
  }

  loadVersion(versionId: string): EventSetVersion | null {
    const database = this.open();
    try {
      const version = database
        .prepare(
          `
        SELECT * FROM event_set_versions_local WHERE id = ? LIMIT 1
      `,
        )
        .get(versionId) as Record<string, unknown> | undefined;
      if (!version) return null;
      const tracks = database
        .prepare(
          `
        SELECT
          set_tracks.id AS set_track_id,
          set_tracks.position,
          set_tracks.provider_refs_json,
          tracks.*
        FROM event_set_tracks_local AS set_tracks
        JOIN canonical_tracks AS tracks
          ON tracks.id = set_tracks.canonical_track_id
        WHERE set_tracks.version_id = ?
        ORDER BY set_tracks.position ASC
      `,
        )
        .all(versionId) as Array<Record<string, unknown>>;
      return localVersion(version, tracks);
    } finally {
      database.close();
    }
  }

  versionEtag(versionId: string): string | null {
    const database = this.open();
    try {
      const row = database
        .prepare(
          `
        SELECT etag FROM event_set_versions_local WHERE id = ? LIMIT 1
      `,
        )
        .get(versionId) as { etag?: string | null } | undefined;
      return row?.etag ?? null;
    } finally {
      database.close();
    }
  }

  state(): LocalEventSetState {
    const database = this.open();
    try {
      const row = database
        .prepare("SELECT * FROM event_set_runtime_state WHERE id = 1")
        .get() as Record<string, unknown>;
      return {
        activeEventSetId: stringOrNull(row.active_event_set_id),
        activeVersionId: stringOrNull(row.active_version_id),
        manualPosition: Number(row.manual_position ?? 0),
        mode: row.mode === "spotify-live" ? "spotify-live" : "manual",
      };
    } finally {
      database.close();
    }
  }

  activate(input: {
    eventSetId: string;
    versionId: string;
    mode?: "manual" | "spotify-live";
  }): LocalEventSetState {
    const database = this.open();
    try {
      const belongs = database
        .prepare(
          `
        SELECT 1 FROM event_set_versions_local
        WHERE id = ? AND event_set_id = ? LIMIT 1
      `,
        )
        .get(input.versionId, input.eventSetId);
      if (!belongs) throw new Error("event_set_version_not_cached");
      database
        .prepare(
          `
        UPDATE event_set_runtime_state SET
          active_event_set_id = ?, active_version_id = ?,
          manual_position = 0, mode = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = 1
      `,
        )
        .run(input.eventSetId, input.versionId, input.mode ?? "manual");
      return this.readState(database);
    } finally {
      database.close();
    }
  }

  setMode(mode: "manual" | "spotify-live"): LocalEventSetState {
    const database = this.open();
    try {
      database
        .prepare(
          `
        UPDATE event_set_runtime_state
        SET mode = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1
      `,
        )
        .run(mode);
      return this.readState(database);
    } finally {
      database.close();
    }
  }

  setManualPosition(position: number): LocalEventSetState {
    const database = this.open();
    try {
      const state = this.readState(database);
      if (!state.activeVersionId) throw new Error("event_set_not_active");
      const count = database
        .prepare(
          `
        SELECT count(*) AS count FROM event_set_tracks_local WHERE version_id = ?
      `,
        )
        .get(state.activeVersionId) as { count: number };
      const safePosition = Math.max(
        0,
        Math.min(count.count - 1, Math.floor(position)),
      );
      database
        .prepare(
          `
        UPDATE event_set_runtime_state
        SET manual_position = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1
      `,
        )
        .run(safePosition);
      return this.readState(database);
    } finally {
      database.close();
    }
  }

  resolveLiveTrack(track: SpotifyLiveStatus["current"]): string | null {
    if (!track) return null;
    const database = this.open();
    try {
      const row = database
        .prepare(
          `
        SELECT canonical_track_id FROM track_identifiers
        WHERE provider = 'spotify' AND identifier_type = 'id' AND value = ?
        LIMIT 1
      `,
        )
        .get(track.id) as { canonical_track_id?: string } | undefined;
      return row?.canonical_track_id ?? null;
    } finally {
      database.close();
    }
  }

  databaseFile(): string {
    return this.databasePath;
  }

  private migrate(): void {
    const database = this.open();
    try {
      database.exec("PRAGMA foreign_keys = ON");
      const applied = this.hasMigration(database);
      const backupPath = applied ? null : this.backup(database);
      database.exec("BEGIN IMMEDIATE");
      try {
        this.ensureMigrationTable(database);
        ensureEventSetSchema(database);
        if (!applied) {
          migrateLegacyTrackLinks(database);
          database
            .prepare(
              `INSERT INTO vj_feature_migrations (name, backup_path)
               VALUES (?, ?)`,
            )
            .run(FEATURE_MIGRATION, backupPath);
        }
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    } finally {
      database.close();
    }
  }

  private hasMigration(database: DatabaseSync): boolean {
    const table = database
      .prepare(
        `SELECT 1 FROM sqlite_master
         WHERE type = 'table' AND name = 'vj_feature_migrations'`,
      )
      .get();
    if (!table) return false;
    return Boolean(
      database
        .prepare("SELECT 1 FROM vj_feature_migrations WHERE name = ?")
        .get(FEATURE_MIGRATION),
    );
  }

  private ensureMigrationTable(database: DatabaseSync): void {
    database.exec(`
      CREATE TABLE IF NOT EXISTS vj_feature_migrations (
        name TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        backup_path TEXT
      );
    `);
  }

  private backup(database: DatabaseSync): string | null {
    return createVerifiedSqliteMigrationBackup({
      database,
      databasePath: this.databasePath,
      backupRoot: path.join(path.dirname(this.databasePath), "backups"),
      filePrefix: "library-pre-event-sets",
    });
  }

  private open(): DatabaseSync {
    const database = new DatabaseSync(this.databasePath);
    database.exec("PRAGMA busy_timeout = 30000; PRAGMA foreign_keys = ON;");
    return database;
  }

  private readState(database: DatabaseSync): LocalEventSetState {
    const row = database
      .prepare("SELECT * FROM event_set_runtime_state WHERE id = 1")
      .get() as Record<string, unknown>;
    return {
      activeEventSetId: stringOrNull(row.active_event_set_id),
      activeVersionId: stringOrNull(row.active_version_id),
      manualPosition: Number(row.manual_position ?? 0),
      mode: row.mode === "spotify-live" ? "spotify-live" : "manual",
    };
  }
}

function localSummary(row: Record<string, unknown>): LocalEventSetSummary {
  return {
    id: String(row.id),
    title: String(row.title),
    activeVersionId: stringOrNull(row.active_version_id),
    latestVersionId: String(row.latest_version_id),
    latestVersionNumber: Number(row.latest_version_number),
    trackCount: Number(row.track_count),
    contentHash: String(row.content_hash),
    syncedAt: String(row.synced_at),
  };
}

function localVersion(
  version: Record<string, unknown>,
  rows: Array<Record<string, unknown>>,
): EventSetVersion {
  return {
    contractVersion: 1,
    id: String(version.id),
    eventSetId: String(version.event_set_id),
    versionNumber: Number(version.version_number),
    status: "PUBLISHED",
    sourceType: version.source_type as EventSetVersion["sourceType"],
    sourceRefId: stringOrNull(version.source_ref_id),
    prompt: null,
    vjBrief: String(version.vj_brief),
    trackCount: Number(version.track_count),
    contentHash: String(version.content_hash),
    publishedAt: stringOrNull(version.published_at),
    tracks: rows.map((row) => ({
      id: String(row.set_track_id),
      position: Number(row.position),
      canonicalKey: String(row.canonical_key),
      recordingMbid: stringOrNull(row.recording_mbid),
      isrcs: JSON.parse(String(row.isrcs_json)) as string[],
      trackName: String(row.title),
      artistName: String(row.artist),
      albumName: stringOrNull(row.album),
      originalYear: numberOrNull(row.original_year),
      durationMs: numberOrNull(row.duration_ms),
      providerRefs: JSON.parse(String(row.provider_refs_json)),
      metadataProvenance: JSON.parse(
        String(row.metadata_provenance_json),
      ) as string[],
    })),
  };
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}
