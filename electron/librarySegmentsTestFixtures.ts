import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";

export function seedProxy(root: string): string {
  const assetRoot = path.join(root, "cache", "assets", "asset_long_party");
  const proxyPath = path.join(assetRoot, "proxy.mp4");
  fs.mkdirSync(assetRoot, { recursive: true });
  fs.writeFileSync(proxyPath, "segment smoke proxy", { mode: 0o600 });
  return proxyPath;
}

export function seedDatabase(databasePath: string, proxyPath: string): void {
  const database = new DatabaseSync(databasePath);
  try {
    database.exec(`
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        status TEXT NOT NULL,
        duration_seconds REAL NOT NULL DEFAULT 0,
        motion REAL NOT NULL DEFAULT 0,
        score REAL NOT NULL DEFAULT 0,
        quality_score REAL NOT NULL DEFAULT 0,
        proxy_path TEXT,
        poster_path TEXT,
        thumbnail_path TEXT,
        folder_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE library_folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE tags (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL UNIQUE
      );
      CREATE TABLE asset_tags (
        asset_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        PRIMARY KEY (asset_id, tag_id)
      );
      CREATE TABLE segments (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL,
        start_seconds REAL NOT NULL,
        end_seconds REAL NOT NULL,
        duration_seconds REAL NOT NULL,
        kind TEXT NOT NULL,
        score REAL NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    insertSeedAssets(database, proxyPath);
    insertSeedSegments(database);
  } finally {
    database.close();
  }
}

export function tagAsset(
  databasePath: string,
  assetId: string,
  tag: string,
): void {
  const database = new DatabaseSync(databasePath);
  const tagId = `tag_${tag.replace(/[^a-z0-9]+/gi, "_")}`;
  try {
    database
      .prepare("INSERT OR IGNORE INTO tags (id, label) VALUES (?, ?)")
      .run(tagId, tag);
    database
      .prepare(
        "INSERT OR IGNORE INTO asset_tags (asset_id, tag_id) VALUES (?, ?)",
      )
      .run(assetId, tagId);
  } finally {
    database.close();
  }
}

export function insertAsset(
  databasePath: string,
  asset: {
    durationSeconds?: number;
    fps?: number;
    id: string;
    metadata: Record<string, unknown>;
    motion: number;
    providerId: string;
    qualityScore: number;
    title: string;
  },
): void {
  const database = new DatabaseSync(databasePath);
  try {
    const values = [
      asset.id,
      asset.title,
      asset.providerId,
      "ready",
      asset.durationSeconds ?? 120,
      asset.motion,
      0.7,
      asset.qualityScore,
      seedProxy(path.dirname(databasePath)),
      JSON.stringify(asset.metadata),
    ];
    const fpsColumn = asset.fps === undefined ? "" : ", fps";
    const fpsPlaceholder = asset.fps === undefined ? "" : ", ?";
    database
      .prepare(
        `INSERT INTO assets (
          id, title, provider_id, status, duration_seconds, motion, score,
          quality_score, proxy_path, metadata_json${fpsColumn}
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?${fpsPlaceholder})`,
      )
      .run(...values, ...(asset.fps === undefined ? [] : [asset.fps]));
  } finally {
    database.close();
  }
}

function insertSeedAssets(database: DatabaseSync, proxyPath: string): void {
  const insert = database.prepare(`
    INSERT INTO assets (
      id, title, provider_id, status, duration_seconds, motion, score,
      quality_score, proxy_path, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insert.run(
    "asset_long_party",
    "Long Party Video",
    "youtube",
    "ready",
    240,
    0.08,
    0.7,
    0.82,
    proxyPath,
    JSON.stringify({ effective_fps: 23.976, scene_cut_count: 12 }),
  );
  insert.run(
    "asset_second_party",
    "Second Party Video",
    "pexels",
    "ready",
    90,
    0.07,
    0.65,
    0.74,
    proxyPath,
    JSON.stringify({ scene_cut_count: 8 }),
  );
  insert.run(
    "asset_unsegmented_upload",
    "Unsegmented Upload",
    "uploads",
    "ready",
    660,
    0.12,
    0.68,
    0.78,
    proxyPath,
    JSON.stringify({ scene_cut_count: 0 }),
  );
}

function insertSeedSegments(database: DatabaseSync): void {
  const insert = database.prepare(`
    INSERT INTO segments (
      id, asset_id, start_seconds, end_seconds, duration_seconds,
      kind, score, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const segment of [
    ["seg_001", 0, 8, 0.7, { initial_anchor: true, motion: 0.08 }],
    ["seg_002", 24, 32, 0.95, { scene_anchor: true, motion: 0.18 }],
    ["seg_003", 64, 72, 0.88, { scene_anchor: true, motion: 0.14 }],
    ["seg_004", 120, 128, 0.84, { scene_anchor: true, motion: 0.11 }],
    ["seg_short", 180, 183, 0.99, { scene_anchor: true, motion: 0.19 }],
  ] as const) {
    insertSegment(insert, "asset_long_party", segment);
  }
  for (const segment of [
    ["second_seg_001", 8, 16, 0.9, { scene_anchor: true, motion: 0.13 }],
    ["second_seg_002", 40, 48, 0.82, { scene_anchor: true, motion: 0.09 }],
  ] as const) {
    insertSegment(insert, "asset_second_party", segment);
  }
}

function insertSegment(
  insert: ReturnType<DatabaseSync["prepare"]>,
  assetId: string,
  segment: readonly [string, number, number, number, Record<string, unknown>],
): void {
  insert.run(
    segment[0],
    assetId,
    segment[1],
    segment[2],
    segment[2] - segment[1],
    "loop_candidate",
    segment[3],
    JSON.stringify(segment[4]),
  );
}
