import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import { loadLibraryPlaylist, resolveLibraryMediaPath } from "./library";

export type LibrarySmokeResult = {
  ok: boolean;
  clipCount: number;
  managementClipCount: number;
  reviewClipVisible: boolean;
  titles: string[];
  managementTitles: string[];
  selectedTitle: string;
  status: {
    readyCount: number;
    duplicateCount: number;
    errorCount: number;
    activeSource: string;
  };
  proxyResolved: boolean;
  escapedPathRejected: boolean;
};

export function runLibrarySmoke(): LibrarySmokeResult {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-library-smoke-"));
  const cacheRoot = path.join(root, "cache");
  const databasePath = path.join(root, "library.sqlite3");
  const assetRoot = path.join(cacheRoot, "assets", "asset_smoke_ready");
  const proxyPath = path.join(assetRoot, "proxy.mp4");

  fs.mkdirSync(assetRoot, { recursive: true });
  fs.writeFileSync(proxyPath, "smoke proxy", { mode: 0o600 });
  createSmokeDatabase(databasePath, proxyPath);

  const library = loadLibraryPlaylist({
    runtimeRoot: root,
    mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
  });
  const managementLibrary = loadLibraryPlaylist({
    runtimeRoot: root,
    playlistSafeOnly: false,
    mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
  });
  const proxyResolved =
    resolveLibraryMediaPath(root, "asset_smoke_ready", "proxy") === proxyPath;
  const escapedPathRejected =
    resolveLibraryMediaPath(root, "asset_smoke_escape", "proxy") === null;
  const titles = library.clips.map((clip) => clip.title);
  const managementTitles = managementLibrary.clips.map((clip) => clip.title);
  const result = {
    ok:
      library.clips.length === 2 &&
      titles.includes("Smoke Ready") &&
      titles.includes("Club Crowd Candidate") &&
      !titles.includes("Risako Industrial  Dance Video vol .15") &&
      !titles.includes("Eight Minute YouTube Clip") &&
      !titles.includes("Eleven Minute YouTube Clip") &&
      !titles.includes("AI Test Pattern") &&
      managementTitles.includes("AI Test Pattern") &&
      managementTitles.includes("Risako Industrial  Dance Video vol .15") &&
      managementTitles.includes("Eight Minute YouTube Clip") &&
      managementTitles.includes("Eleven Minute YouTube Clip") &&
      library.status.activeSource === "library" &&
      proxyResolved &&
      escapedPathRejected,
    clipCount: library.clips.length,
    managementClipCount: managementLibrary.clips.length,
    reviewClipVisible: managementTitles.includes("AI Test Pattern"),
    titles,
    managementTitles,
    selectedTitle: library.clips[0]?.title ?? "",
    status: {
      readyCount: library.status.readyCount,
      duplicateCount: library.status.duplicateCount,
      errorCount: library.status.errorCount,
      activeSource: library.status.activeSource,
    },
    proxyResolved,
    escapedPathRejected,
  };

  fs.rmSync(root, { recursive: true, force: true });
  assertLibrarySmoke(result);
  return result;
}

function createSmokeDatabase(databasePath: string, proxyPath: string): void {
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
        metadata_json TEXT NOT NULL DEFAULT '{}',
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
    `);
    database
      .prepare(
        `
        INSERT INTO assets (
          id, title, provider_id, status, duration_seconds, score,
          quality_score, proxy_path, poster_path
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        "asset_smoke_ready",
        "Smoke Ready",
        "local-folder",
        "ready",
        6,
        0.7,
        0.82,
        proxyPath,
        null,
      );
    database
      .prepare(
        `
        INSERT INTO assets (
          id, title, provider_id, status, duration_seconds, score,
          quality_score, proxy_path
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        "asset_smoke_escape",
        "Smoke Escape",
        "local-folder",
        "ready",
        6,
        0.8,
        0.9,
        "/tmp/escape.mp4",
      );
    database
      .prepare(
        "INSERT INTO assets (id, title, provider_id, status) VALUES (?, ?, ?, ?)",
      )
      .run("asset_smoke_error", "Smoke Error", "local-folder", "error");
    database
      .prepare(
        `
        INSERT INTO assets (
          id, title, provider_id, status, duration_seconds, score,
          quality_score, proxy_path
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        "asset_smoke_short_youtube",
        "Smoke Short YouTube",
        "youtube",
        "ready",
        6,
        0.9,
        0.95,
        proxyPath,
      );
    database
      .prepare(
        `
        INSERT INTO assets (
          id, title, provider_id, status, duration_seconds, motion, score,
          quality_score, proxy_path, metadata_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        "asset_smoke_static_youtube",
        "Smoke Static YouTube",
        "youtube",
        "ready",
        120,
        0.01,
        0.9,
        0.95,
        proxyPath,
        JSON.stringify({ scene_cut_count: 0 }),
      );
    database
      .prepare(
        `
        INSERT INTO assets (
          id, title, provider_id, status, duration_seconds, motion, score,
          quality_score, proxy_path, metadata_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        "asset_smoke_stock_youtube",
        "Crowd Lights - Free Stock Footage",
        "youtube",
        "ready",
        120,
        0.2,
        0.95,
        0.96,
        proxyPath,
        JSON.stringify({ scene_cut_count: 6 }),
      );
    database
      .prepare(
        `
        INSERT INTO assets (
          id, title, provider_id, status, duration_seconds, motion, score,
          quality_score, proxy_path, metadata_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        "asset_smoke_pexels",
        "Club Crowd Candidate",
        "pexels",
        "ready",
        120,
        0.2,
        0.95,
        0.96,
        proxyPath,
        JSON.stringify({ scene_cut_count: 6 }),
      );
    database
      .prepare("INSERT INTO tags (id, label) VALUES (?, ?)")
      .run("tag_party", "party-ready");
    database
      .prepare("INSERT INTO tags (id, label) VALUES (?, ?)")
      .run("tag_test_pattern", "test-pattern");
    database
      .prepare("INSERT INTO tags (id, label) VALUES (?, ?)")
      .run("tag_low_motion", "low-motion");
    database
      .prepare("INSERT INTO asset_tags (asset_id, tag_id) VALUES (?, ?)")
      .run("asset_smoke_ready", "tag_party");
    database
      .prepare(
        `
        INSERT INTO assets (
          id, title, provider_id, status, duration_seconds, score,
          quality_score, proxy_path
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        "asset_smoke_test_pattern",
        "AI Test Pattern",
        "ai-google",
        "ready",
        8,
        0.18,
        0.18,
        proxyPath,
      );
    database
      .prepare("INSERT INTO asset_tags (asset_id, tag_id) VALUES (?, ?)")
      .run("asset_smoke_test_pattern", "tag_test_pattern");
    database
      .prepare(
        `
        INSERT INTO assets (
          id, title, provider_id, status, duration_seconds, motion, score,
          quality_score, proxy_path, metadata_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        "asset_smoke_low_motion_youtube",
        "Risako Industrial  Dance Video vol .15",
        "youtube",
        "ready",
        198,
        0.18,
        0.81,
        0.82,
        proxyPath,
        JSON.stringify({ scene_cut_count: 8 }),
      );
    database
      .prepare("INSERT INTO asset_tags (asset_id, tag_id) VALUES (?, ?)")
      .run("asset_smoke_low_motion_youtube", "tag_low_motion");
    database
      .prepare(
        `
        INSERT INTO assets (
          id, title, provider_id, status, duration_seconds, motion, score,
          quality_score, proxy_path, metadata_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        "asset_smoke_eight_minute_youtube",
        "Eight Minute YouTube Clip",
        "youtube",
        "ready",
        500,
        0.24,
        0.9,
        0.9,
        proxyPath,
        JSON.stringify({ scene_cut_count: 18 }),
      );
    database
      .prepare(
        `
        INSERT INTO assets (
          id, title, provider_id, status, duration_seconds, motion, score,
          quality_score, proxy_path, metadata_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        "asset_smoke_long_youtube",
        "Eleven Minute YouTube Clip",
        "youtube",
        "ready",
        660,
        0.24,
        0.9,
        0.9,
        proxyPath,
        JSON.stringify({ scene_cut_count: 18 }),
      );
  } finally {
    database.close();
  }
}

function assertLibrarySmoke(result: LibrarySmokeResult): void {
  if (!result.ok) {
    throw new Error(`Library smoke failed: ${JSON.stringify(result)}`);
  }
}
