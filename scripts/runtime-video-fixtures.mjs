import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { resolveNativeCommand } from "./native-tool-command.mjs";
import { run } from "./run-command.mjs";

const ffmpegCommand = resolveNativeCommand("ffmpeg");

export async function seedRuntimeVideoLibrary({
  assetIdPrefix,
  clipCount,
  clipDurationSeconds,
  fixtureTimeoutMs = 30_000,
  metadata = {},
  runtimeRoot,
  sourceHashPrefix,
  titlePrefix,
}) {
  const cacheRoot = path.join(runtimeRoot, "cache", "assets");
  const databasePath = path.join(runtimeRoot, "library.sqlite3");
  const assets = [];

  await fs.mkdir(cacheRoot, { recursive: true });

  for (let index = 0; index < clipCount; index += 1) {
    const assetId = fixtureAssetId(assetIdPrefix, index);
    const assetRoot = path.join(cacheRoot, assetId);
    const proxyPath = path.join(assetRoot, "proxy.mp4");
    await fs.mkdir(assetRoot, { recursive: true });
    await generateRuntimeFixtureVideo({
      durationSeconds: clipDurationSeconds,
      fixtureTimeoutMs,
      index,
      outputPath: proxyPath,
    });
    const proxySha256 = crypto
      .createHash("sha256")
      .update(await fs.readFile(proxyPath))
      .digest("hex");
    assets.push({
      assetId,
      proxyPath,
      proxySha256,
      title: `${titlePrefix} ${String(index + 1).padStart(2, "0")}`,
    });
  }

  // Loaded lazily: dist-electron exists only after the runtime build, and gate
  // scripts importing this module must still answer --help and --preflight-only.
  const { DatabaseSync } = await import("../dist-electron/sqliteDatabase.js");
  const database = new DatabaseSync(databasePath);

  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        source_hash TEXT NOT NULL UNIQUE,
        source_path TEXT NOT NULL,
        title TEXT NOT NULL,
        provider_id TEXT NOT NULL,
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
      CREATE TABLE IF NOT EXISTS library_folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS tags (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS asset_tags (
        asset_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        PRIMARY KEY (asset_id, tag_id)
      );
    `);

    const insertAsset = database.prepare(`
      INSERT INTO assets (
        id, source_hash, source_path, title, provider_id, status,
        duration_seconds, width, height, fps, video_codec, container,
        brightness, motion, score, quality_score, proxy_path, metadata_json
      )
      VALUES (?, ?, ?, ?, 'local-folder', 'ready', ?, 320, 180, 60, 'h264',
        'mp4', 0.52, 0.42, 0.9, 0.92, ?, ?)
    `);

    for (const [index, asset] of assets.entries()) {
      insertAsset.run(
        asset.assetId,
        `${sourceHashPrefix}-${index}`,
        asset.proxyPath,
        asset.title,
        clipDurationSeconds,
        asset.proxyPath,
        JSON.stringify({
          effective_fps: 60,
          ...metadata,
          proxy_frame_rate: 60,
          proxy_frame_rate_mode: "cfr",
          proxy_sha256: asset.proxySha256,
        }),
      );
    }
  } finally {
    database.close();
  }

  return assets;
}

export async function generateRuntimeFixtureVideo({
  durationSeconds,
  fixtureTimeoutMs = 30_000,
  index = 0,
  outputPath,
}) {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await generateFixtureVideo(
    outputPath,
    index,
    durationSeconds,
    fixtureTimeoutMs,
  );
  return outputPath;
}

function generateFixtureVideo(
  outputPath,
  index,
  durationSeconds,
  fixtureTimeoutMs,
) {
  return run(
    ffmpegCommand,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=60",
      "-vf",
      `hue=h=${(index * 17) % 360},format=yuv420p`,
      "-t",
      String(durationSeconds),
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "28",
      outputPath,
    ],
    { stdio: "ignore", timeoutMs: fixtureTimeoutMs },
  );
}

function fixtureAssetId(prefix, index) {
  return `${prefix}_${String(index + 1).padStart(3, "0")}`;
}
