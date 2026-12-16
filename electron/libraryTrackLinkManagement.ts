import fs from "node:fs";
import path from "node:path";
import type {
  LibraryTrackChoice,
  LibraryTrackLinkState,
  LibraryTrackLinkUpdate,
  LibraryTrackLinkUpdateResult,
} from "./libraryTrackLinkTypes";
import {
  libraryTrackLinkSql,
  parseLibraryTrackLinks,
  tableExists,
} from "./libraryTrackLinks";
import { DatabaseSync } from "./sqliteDatabase";

export const manualUploadTrackLinkSource = "uploads:manual";
const maxManualTrackLinks = 20;

export class LibraryTrackLinkConflictError extends Error {
  readonly code = "track_link_revision_conflict";
  constructor(readonly current: LibraryTrackLinkState) {
    super("Track links changed since they were loaded.");
  }
}

export class LibraryTrackLinkValidationError extends Error {
  readonly code = "invalid_track_link_update";
}

export function ensureLibraryTrackLinkManagementSchema(
  runtimeRoot: string,
): void {
  const databasePath = trackDatabasePath(runtimeRoot);
  if (!fs.existsSync(databasePath)) return;
  withDatabase(databasePath, (database) => ensureManagementSchema(database));
}

export function readLibraryTrackLinkState(
  runtimeRoot: string,
  rawAssetId: unknown,
): LibraryTrackLinkState {
  const assetId = sanitizeAssetId(rawAssetId);
  const databasePath = trackDatabasePath(runtimeRoot);
  return withDatabase(databasePath, (database) => {
    ensureManagementSchema(database);
    return readState(database, assetId);
  });
}

export function replaceManualLibraryTrackLinks(
  runtimeRoot: string,
  rawAssetId: unknown,
  rawUpdate: unknown,
  allowedChoices: readonly LibraryTrackChoice[],
): LibraryTrackLinkUpdateResult {
  const assetId = sanitizeAssetId(rawAssetId);
  const update = sanitizeUpdate(rawUpdate);
  const allowedIds = new Set(
    allowedChoices.map((choice) => choice.canonicalTrackId),
  );
  if (update.canonicalTrackIds.some((trackId) => !allowedIds.has(trackId))) {
    throw new LibraryTrackLinkValidationError(
      "Only tracks from the server catalog can be linked.",
    );
  }

  return withDatabase(trackDatabasePath(runtimeRoot), (database) => {
    ensureManagementSchema(database);
    database.exec("BEGIN IMMEDIATE");
    try {
      const current = readState(database, assetId);
      if (current.revision !== update.revision) {
        throw new LibraryTrackLinkConflictError(current);
      }

      const previousIds = manualCanonicalTrackIds(database, assetId);
      const changed = !sameIds(previousIds, update.canonicalTrackIds);
      if (!changed) {
        database.exec("COMMIT");
        return { ...current, changed: false };
      }

      database
        .prepare(
          "DELETE FROM visual_asset_links WHERE asset_id = ? AND source = ?",
        )
        .run(assetId, manualUploadTrackLinkSource);

      const choiceById = new Map(
        allowedChoices.map((choice) => [choice.canonicalTrackId, choice]),
      );
      for (const canonicalTrackId of update.canonicalTrackIds) {
        const choice = choiceById.get(canonicalTrackId)!;
        database
          .prepare(
            `
            INSERT INTO visual_asset_links (
              canonical_track_id, asset_id, source, match_score,
              created_from, context_json, updated_at
            ) VALUES (?, ?, ?, 100, 'library-editor', ?, CURRENT_TIMESTAMP)
            ON CONFLICT(canonical_track_id, asset_id, source) DO UPDATE SET
              match_score = excluded.match_score,
              created_from = excluded.created_from,
              context_json = excluded.context_json,
              updated_at = CURRENT_TIMESTAMP
            `,
          )
          .run(
            canonicalTrackId,
            assetId,
            manualUploadTrackLinkSource,
            JSON.stringify({
              artist: choice.artist,
              source: "manual",
              title: choice.title,
              trackId: choice.trackIds[0] ?? canonicalTrackId,
            }),
          );
      }

      const nextRevision = current.revision + 1;
      database
        .prepare(
          `
          INSERT INTO visual_asset_link_revisions (asset_id, revision, updated_at)
          VALUES (?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(asset_id) DO UPDATE SET
            revision = excluded.revision,
            updated_at = CURRENT_TIMESTAMP
          `,
        )
        .run(assetId, nextRevision);
      database
        .prepare(
          "UPDATE assets SET updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        )
        .run(assetId);

      const next = readState(database, assetId);
      database.exec("COMMIT");
      return { ...next, changed: true };
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  });
}

function readState(
  database: DatabaseSync,
  assetId: string,
): LibraryTrackLinkState {
  const trackLinks = libraryTrackLinkSql(database);
  const row = database
    .prepare(
      `
      SELECT assets.id, ${trackLinks.select}
      FROM assets
      ${trackLinks.join}
      WHERE assets.id = ?
      GROUP BY assets.id
      LIMIT 1
      `,
    )
    .get(assetId) as
    | {
        id?: string;
        track_links_json?: string | null;
        track_link_revision?: number | null;
      }
    | undefined;
  if (!row?.id)
    throw new LibraryTrackLinkValidationError("Unknown library asset.");
  return {
    assetId,
    revision: Math.max(0, Number(row.track_link_revision ?? 0)),
    links: parseLibraryTrackLinks(row.track_links_json ?? null) ?? [],
  };
}

function ensureManagementSchema(database: DatabaseSync): void {
  database.exec("PRAGMA busy_timeout = 30000");
  if (
    !tableExists(database, "assets") ||
    !tableExists(database, "visual_asset_links")
  ) {
    throw new LibraryTrackLinkValidationError(
      "Library track-link schema is unavailable.",
    );
  }
  database.exec(`
    CREATE TABLE IF NOT EXISTS visual_asset_link_revisions (
      asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

function sanitizeUpdate(value: unknown): LibraryTrackLinkUpdate {
  if (!isRecord(value) || !Array.isArray(value.canonicalTrackIds)) {
    throw new LibraryTrackLinkValidationError("Invalid track-link update.");
  }
  const revision = Number(value.revision);
  if (!Number.isInteger(revision) || revision < 0) {
    throw new LibraryTrackLinkValidationError("Invalid track-link revision.");
  }
  const canonicalTrackIds = [
    ...new Set(value.canonicalTrackIds.map(sanitizeTrackId)),
  ];
  if (canonicalTrackIds.length > maxManualTrackLinks) {
    throw new LibraryTrackLinkValidationError(
      `At most ${maxManualTrackLinks} tracks can be linked.`,
    );
  }
  return { canonicalTrackIds, revision };
}

function manualCanonicalTrackIds(
  database: DatabaseSync,
  assetId: string,
): string[] {
  return (
    database
      .prepare(
        "SELECT canonical_track_id FROM visual_asset_links WHERE asset_id = ? AND source = ? ORDER BY canonical_track_id",
      )
      .all(assetId, manualUploadTrackLinkSource) as Array<{
      canonical_track_id: string;
    }>
  ).map((row) => row.canonical_track_id);
}

function sameIds(left: string[], right: string[]): boolean {
  const normalizedRight = [...right].sort();
  return (
    left.length === normalizedRight.length &&
    left.every((id, index) => id === normalizedRight[index])
  );
}

function sanitizeAssetId(value: unknown): string {
  const id = String(value ?? "");
  if (!/^[a-zA-Z0-9_-]{3,96}$/u.test(id)) {
    throw new LibraryTrackLinkValidationError("Invalid asset id.");
  }
  return id;
}

function sanitizeTrackId(value: unknown): string {
  const id = typeof value === "string" ? value.trim() : "";
  if (!/^[a-zA-Z0-9:_-]{2,160}$/u.test(id)) {
    throw new LibraryTrackLinkValidationError("Invalid canonical track id.");
  }
  return id;
}

function trackDatabasePath(runtimeRoot: string): string {
  return path.join(path.resolve(runtimeRoot), "library.sqlite3");
}

function withDatabase<T>(
  databasePath: string,
  callback: (database: DatabaseSync) => T,
): T {
  if (!fs.existsSync(databasePath)) {
    throw new LibraryTrackLinkValidationError(
      "Library database is unavailable.",
    );
  }
  const database = new DatabaseSync(databasePath);
  try {
    return callback(database);
  } finally {
    database.close();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
