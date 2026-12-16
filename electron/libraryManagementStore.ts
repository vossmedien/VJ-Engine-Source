import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import type { LibraryFolder } from "./libraryManagement";

export type LibraryFolderRow = {
  id: string;
  name: string;
  created_at: string | null;
  updated_at: string | null;
};

export type AssetPathRow = {
  id: string;
  provider_id: string | null;
  title: string | null;
  source_path: string | null;
  proxy_path: string | null;
  poster_path: string | null;
  thumbnail_path: string | null;
  metadata_json: string | null;
  download_source_url: string | null;
};

export function withDatabase<T>(
  databasePath: string,
  callback: (database: DatabaseSync) => T,
): T {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const database = new DatabaseSync(databasePath);

  try {
    database.exec("PRAGMA busy_timeout = 30000");
    return callback(database);
  } finally {
    database.close();
  }
}

export function ensureSchema(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS library_folders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  if (!tableExists(database, "assets")) {
    return;
  }

  ensureColumn(database, "assets", "folder_id", "TEXT");
  ensureColumn(database, "assets", "created_at", "TEXT");
  ensureColumn(database, "assets", "updated_at", "TEXT");
  ensureColumn(database, "assets", "fps", "REAL NOT NULL DEFAULT 0");
  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_assets_folder_id ON assets(folder_id);
  `);
}

export function ensureTagSchema(database: DatabaseSync): void {
  if (!tableExists(database, "assets")) {
    return;
  }

  database.exec(`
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
  `);
}

export function tableExists(
  database: DatabaseSync,
  tableName: string,
): boolean {
  const row = database
    .prepare(
      `
      SELECT name
      FROM sqlite_master
      WHERE type = 'table' AND name = ?
      LIMIT 1
      `,
    )
    .get(tableName);

  return Boolean(row);
}

export function ensureColumn(
  database: DatabaseSync,
  tableName: string,
  columnName: string,
  definition: string,
): void {
  const columns = database
    .prepare(`PRAGMA table_info(${tableName})`)
    .all() as Array<{ name: string }>;

  if (!columns.some((column) => column.name === columnName)) {
    database.exec(
      `ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`,
    );
  }
}

export function uniqueFolderId(database: DatabaseSync, name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 34);

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const suffix = crypto.randomBytes(4).toString("hex");
    const id = `folder_${slug || "custom"}_${suffix}`;
    const existing = database
      .prepare("SELECT id FROM library_folders WHERE id = ? LIMIT 1")
      .get(id);

    if (!existing) {
      return id;
    }
  }

  throw new Error("Could not create a unique folder id.");
}

export function readFolder(database: DatabaseSync, id: string): LibraryFolder {
  const row = database
    .prepare(
      `
      SELECT id, name, created_at, updated_at
      FROM library_folders
      WHERE id = ?
      LIMIT 1
      `,
    )
    .get(id) as LibraryFolderRow | undefined;

  if (!row) {
    throw new Error("Library folder not found.");
  }

  return rowToFolder(row);
}

export function rowToFolder(row: LibraryFolderRow): LibraryFolder {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at ?? "",
    updatedAt: row.updated_at ?? row.created_at ?? "",
  };
}

export function sanitizeFolderName(value: unknown): string {
  const name = normalizeVisibleText(value, 80);

  if (!name) {
    throw new Error("Library folder name is required.");
  }

  return name;
}

export function sanitizeAssetTitle(value: unknown): string {
  const title = normalizeVisibleText(value, 180);

  if (!title) {
    throw new Error("Asset title is required.");
  }

  return title;
}

export function normalizeVisibleText(
  value: unknown,
  maxLength: number,
): string {
  const text = Array.from(String(value ?? ""))
    .map((char) => {
      const code = char.charCodeAt(0);

      return code < 32 || code === 127 ? " " : char;
    })
    .join("");

  return text.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

export function sanitizeAssetId(value: unknown): string {
  const id = String(value ?? "");

  if (!/^[a-zA-Z0-9_-]{3,96}$/.test(id)) {
    throw new Error("Invalid asset id.");
  }

  return id;
}

export function sanitizeFolderId(value: unknown): string {
  const id = String(value ?? "");

  if (!/^folder_[a-zA-Z0-9_-]{3,80}$/.test(id)) {
    throw new Error("Invalid library folder id.");
  }

  return id;
}

export function libraryDatabasePath(runtimeRoot: string): string {
  return path.join(path.resolve(runtimeRoot), "library.sqlite3");
}

export function deleteAssetRows(database: DatabaseSync, id: string): void {
  for (const tableName of [
    "asset_tags",
    "asset_analysis",
    "downloads",
    "jobs",
    "segments",
  ]) {
    if (tableExists(database, tableName)) {
      database.prepare(`DELETE FROM ${tableName} WHERE asset_id = ?`).run(id);
    }
  }
}

export const userAcceptedTag = "user-accepted";

export function assetExists(database: DatabaseSync, id: string): boolean {
  if (!tableExists(database, "assets")) {
    return false;
  }

  return Boolean(
    database.prepare("SELECT id FROM assets WHERE id = ? LIMIT 1").get(id),
  );
}

export function addAssetTag(
  database: DatabaseSync,
  assetId: string,
  label: string,
): void {
  const tagId = tagIdForLabel(label);
  database
    .prepare("INSERT OR IGNORE INTO tags (id, label) VALUES (?, ?)")
    .run(tagId, label);
  database
    .prepare(
      "INSERT OR IGNORE INTO asset_tags (asset_id, tag_id) VALUES (?, ?)",
    )
    .run(assetId, tagId);
}

export function removeAssetTags(
  database: DatabaseSync,
  assetId: string,
  labels: readonly string[],
): void {
  for (const label of labels) {
    database
      .prepare(
        `
        DELETE FROM asset_tags
        WHERE asset_id = ?
          AND tag_id IN (SELECT id FROM tags WHERE label = ?)
        `,
      )
      .run(assetId, label);
  }
}

export function tagIdForLabel(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
}

export function recordUserRejectedProviderAsset(
  database: DatabaseSync,
  row: AssetPathRow,
): void {
  if (row.provider_id !== "youtube") {
    return;
  }

  const sourceUrl = row.download_source_url ?? sourceUrlFromMetadata(row);
  const videoId = sourceUrl ? youtubeVideoIdFromUrl(sourceUrl) : null;

  if (!videoId) {
    return;
  }

  if (tableExists(database, "provider_blocklist")) {
    database
      .prepare(
        `
        INSERT INTO provider_blocklist (
          id, provider_id, kind, value, reason
        )
        VALUES (?, 'youtube', 'video_id', ?, ?)
        ON CONFLICT(provider_id, kind, value) DO UPDATE SET
          reason = excluded.reason
        `,
      )
      .run(
        deterministicId("block", `video_id:${videoId}`),
        videoId,
        "Rejected from library by user",
      );
  }

  if (tableExists(database, "provider_candidates")) {
    database
      .prepare(
        `
        INSERT INTO provider_candidates (
          id, provider_id, external_id, title, url, status,
          score, metadata_json, updated_at
        )
        VALUES (?, 'youtube', ?, ?, ?, 'user-rejected', 0, '{}', CURRENT_TIMESTAMP)
        ON CONFLICT(provider_id, external_id) DO UPDATE SET
          status = 'user-rejected',
          updated_at = CURRENT_TIMESTAMP
        `,
      )
      .run(
        deterministicId("cand", `youtube:${videoId}`),
        videoId,
        row.title ?? videoId,
        sourceUrl ?? "",
      );
  }
}

export function sourceUrlFromMetadata(row: AssetPathRow): string | null {
  try {
    const metadata = JSON.parse(row.metadata_json ?? "{}") as {
      provider?: { source_url?: unknown };
    };
    return typeof metadata.provider?.source_url === "string"
      ? metadata.provider.source_url
      : null;
  } catch {
    return null;
  }
}

export function youtubeVideoIdFromUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);

    if (parsed.hostname === "youtu.be") {
      return normalizeYoutubeVideoId(parsed.pathname.slice(1).split("/")[0]);
    }

    if (
      parsed.hostname.endsWith("youtube.com") &&
      parsed.pathname === "/watch"
    ) {
      return normalizeYoutubeVideoId(parsed.searchParams.get("v") ?? "");
    }
  } catch {
    return null;
  }

  return null;
}

export function normalizeYoutubeVideoId(videoId: string): string | null {
  return /^[a-zA-Z0-9_-]{11}$/.test(videoId) ? videoId : null;
}

export function deterministicId(prefix: string, value: string): string {
  return `${prefix}_${crypto
    .createHash("sha256")
    .update(value)
    .digest("hex")
    .slice(0, 24)}`;
}

export function deleteAssetFiles(
  root: string,
  assetId: string,
  pathsToDelete: Iterable<string>,
): void {
  for (const filePath of pathsToDelete) {
    if (!isInside(root, filePath)) {
      continue;
    }

    fs.rmSync(filePath, { force: true });

    const parent = path.dirname(filePath);
    if (isAssetCacheDirectory(root, assetId, parent)) {
      fs.rmSync(parent, { force: true, recursive: true });
    }
  }
}

export function isAssetCacheDirectory(
  root: string,
  assetId: string,
  candidate: string,
): boolean {
  const assetsRoot = path.join(root, "cache", "assets");

  return (
    path.basename(candidate) === assetId && isInside(assetsRoot, candidate)
  );
}

export function isInside(root: string, candidate: string): boolean {
  const relativePath = path.relative(
    path.resolve(root),
    path.resolve(candidate),
  );
  return (
    relativePath === "" ||
    (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))
  );
}
