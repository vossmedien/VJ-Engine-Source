import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "../dist-electron/sqliteDatabase.js";
import { run } from "./run-command.mjs";
import { resolveNativeCommand } from "./native-tool-command.mjs";

const ffmpegCommand = resolveNativeCommand("ffmpeg");

export async function seedRuntime(rootPath, args) {
  const cacheRoot = path.join(rootPath, "cache", "assets");
  const templatePath = path.join(rootPath, "seed-template.mp4");

  await fs.mkdir(cacheRoot, { recursive: true });
  await generateTemplateVideo(templatePath, args);
  await seedDatabase(rootPath, cacheRoot, templatePath, args.assetCount, args);
}

export async function generateTemplateVideo(outputPath, args) {
  await run(
    ffmpegCommand,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "mandelbrot=size=640x360:rate=30:start_x=-0.743644:start_y=-0.131826:start_scale=3:end_scale=0.3",
      "-vf",
      "hue=h=120:s=1.1,format=yuv420p",
      "-t",
      String(args.clipDurationSeconds),
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "30",
      outputPath,
    ],
    { stdio: "ignore", timeoutMs: 60_000 },
  );
}

export async function seedDatabase(
  rootPath,
  cacheRoot,
  templatePath,
  assetCount,
  args,
) {
  const database = new DatabaseSync(path.join(rootPath, "library.sqlite3"));

  try {
    createSchema(database);
    const insertAsset = database.prepare(`
      INSERT INTO assets (
        id, source_hash, source_path, provider_id, title, status,
        duration_seconds, width, height, fps, video_codec, container,
        brightness, motion, score, quality_score, proxy_path, metadata_json
      )
      VALUES (?, ?, ?, ?, ?, 'ready', ?, 640, 360, 30, 'h264', 'mp4',
        0.52, 0.42, 0.9, 0.92, ?, ?)
    `);

    for (let index = 0; index < assetCount; index += 1) {
      const assetId = assetIdForIndex(index);
      const assetRoot = path.join(cacheRoot, assetId);
      const proxyPath = path.join(assetRoot, "proxy.mp4");
      const providerId = index === 0 ? "uploads" : "local-folder";

      await fs.mkdir(assetRoot, { recursive: true });
      await fs.copyFile(templatePath, proxyPath);
      insertAsset.run(
        assetId,
        `set-long-runtime-${index}`,
        proxyPath,
        providerId,
        `${providerId === "uploads" ? "Upload" : "Local"} Long Set Dance Clip ${String(index + 1).padStart(3, "0")}`,
        args.clipDurationSeconds,
        proxyPath,
        JSON.stringify({
          scene_cut_count: 6,
          set_autopilot_long_runtime_smoke: true,
          source_id: `set-long-runtime-${index}`,
        }),
      );
    }
  } finally {
    database.close();
  }
}

export function createSchema(database) {
  database.exec(`
    CREATE TABLE providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      config_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE assets (
      id TEXT PRIMARY KEY,
      source_hash TEXT NOT NULL UNIQUE,
      source_path TEXT NOT NULL,
      provider_id TEXT NOT NULL,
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
      duplicate_of TEXT,
      folder_id TEXT,
      proxy_path TEXT,
      poster_path TEXT,
      thumbnail_path TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX idx_assets_status ON assets(status);
    CREATE INDEX idx_assets_provider ON assets(provider_id);
    CREATE INDEX idx_assets_quality_score ON assets(quality_score);
    CREATE TABLE library_folders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE tags (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE asset_tags (
      asset_id TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      PRIMARY KEY (asset_id, tag_id)
    );
    CREATE TABLE track_clip_links (
      track_id TEXT NOT NULL,
      asset_id TEXT NOT NULL,
      source TEXT NOT NULL,
      match_score REAL NOT NULL DEFAULT 1,
      created_from TEXT,
      context_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (track_id, asset_id, source)
    );
    INSERT INTO providers (id, name, kind, enabled, config_json)
    VALUES
      ('local-folder', 'Local Folder', 'local', 1, '{}'),
      ('uploads', 'Uploads', 'upload', 1, '{"local":true}');
  `);
}

export async function writeSetAutopilotSnapshot(rootPath, args) {
  const request = {
    maxDownloads: args.targetCount,
    maxDurationSeconds: 90,
    minDurationSeconds: 10,
    minQualityScore: 0,
    perQueryLimit: 20,
    providers: ["local-folder"],
    rejectTags: [],
    sourceMetadata: {
      autopilot_runtime_minutes: Math.ceil(args.targetDurationSeconds / 60),
      autopilot_target_count: args.targetCount,
      autopilot_target_duration_seconds: args.targetDurationSeconds,
      operation_scope: "set-autopilot",
      operation_title: "Set autopilot long runtime smoke",
    },
    style: "techno crowd dancer footage",
    targetCount: args.targetCount,
    targetDurationSeconds: args.targetDurationSeconds,
    timeoutSeconds: 1200,
  };
  const snapshot = {
    lastRunId: "set_long_runtime_seed",
    request,
    updatedAt: new Date().toISOString(),
    version: 1,
  };

  await fs.writeFile(
    path.join(rootPath, "set-autopilot-session.json"),
    `${JSON.stringify(snapshot, null, 2)}\n`,
  );
  await fs.writeFile(
    path.join(rootPath, "last-set-autopilot-request.json"),
    `${JSON.stringify(snapshot, null, 2)}\n`,
  );
}

export function assetIdForIndex(index) {
  return `seed-asset-${String(index).padStart(3, "0")}`;
}
