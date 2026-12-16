import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import { afterEach, describe, expect, it } from "vitest";
import { loadRemoteLibraryPlaylist } from "./libraryPlaylistLoader";
import type { RemoteServer } from "./remoteServer";

const temporaryRoots: string[] = [];
const originalMinNetworkDuration =
  process.env.VJ_ENGINE_MIN_NETWORK_DURATION_SECONDS;

describe("remote library playlist loader", () => {
  afterEach(() => {
    if (originalMinNetworkDuration === undefined) {
      delete process.env.VJ_ENGINE_MIN_NETWORK_DURATION_SECONDS;
    } else {
      process.env.VJ_ENGINE_MIN_NETWORK_DURATION_SECONDS =
        originalMinNetworkDuration;
    }

    for (const root of temporaryRoots.splice(0)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("uses the app autoplay duration default for useful short network clips", () => {
    delete process.env.VJ_ENGINE_MIN_NETWORK_DURATION_SECONDS;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-remote-library-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root, "asset_short_party");

    seedDatabase(path.join(root, "library.sqlite3"), proxyPath);

    const playlist = loadRemoteLibraryPlaylist({
      runtimeRoot: root,
      remote: {} as RemoteServer,
      mediaUrlForAsset: (_remote, assetId, kind) =>
        `media://${assetId}/${kind}`,
      options: { expandSegments: true },
    });

    expect(playlist.clips.map((clip) => clip.assetId)).toContain(
      "asset_short_party",
    );
    expect(playlist.clips.map((clip) => clip.assetId)).not.toContain(
      "asset_tiny_loop",
    );
  });

  it("loads larger prepared playlists by default", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-remote-library-"));
    temporaryRoots.push(root);
    const proxyPath = seedProxy(root, "asset_short_party");
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, proxyPath);
    const database = new DatabaseSync(databasePath);

    try {
      for (let index = 0; index < 68; index += 1) {
        const id = `asset_party_${String(index).padStart(2, "0")}`;

        insertAsset(database, {
          durationSeconds: 18,
          id,
          metadata: { scene_cut_count: 3 },
          motion: 0.18,
          providerId: "pexels",
          proxyPath: seedProxy(root, id),
          qualityScore: 0.75,
          title: `Pexels real dance floor crowd ${index}`,
        });
      }
    } finally {
      database.close();
    }

    const playlist = loadRemoteLibraryPlaylist({
      runtimeRoot: root,
      remote: {} as RemoteServer,
      mediaUrlForAsset: (_remote, assetId, kind) =>
        `media://${assetId}/${kind}`,
      options: { expandSegments: false, playlistSafeOnly: false },
    });

    expect(playlist.clips).toHaveLength(70);
  });

  it("uses the prepared thumbnail for list surfaces", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-remote-library-"));
    temporaryRoots.push(root);
    const assetId = "asset_short_party";
    const proxyPath = seedProxy(root, assetId);
    const databasePath = path.join(root, "library.sqlite3");
    const assetRoot = path.dirname(proxyPath);
    const posterPath = path.join(assetRoot, "poster.jpg");
    const thumbnailPath = path.join(assetRoot, "thumbnail.jpg");

    seedDatabase(databasePath, proxyPath);
    fs.writeFileSync(posterPath, "poster", { mode: 0o600 });
    fs.writeFileSync(thumbnailPath, "thumbnail", { mode: 0o600 });
    const database = new DatabaseSync(databasePath);

    try {
      database
        .prepare(
          "UPDATE assets SET poster_path = ?, thumbnail_path = ? WHERE id = ?",
        )
        .run(posterPath, thumbnailPath, assetId);
    } finally {
      database.close();
    }

    const playlist = loadRemoteLibraryPlaylist({
      runtimeRoot: root,
      remote: {} as RemoteServer,
      mediaUrlForAsset: (_remote, id, kind) => `media://${id}/${kind}`,
      options: { expandSegments: false, playlistSafeOnly: false },
    });
    const clip = playlist.clips.find((item) => item.assetId === assetId);

    expect(clip).toMatchObject({
      posterSrc: `media://${assetId}/poster`,
      thumbnailSrc: `media://${assetId}/thumbnail`,
    });
  });

  it("honors explicit long-set load limits above the default page size", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-remote-library-"));
    temporaryRoots.push(root);
    const databasePath = path.join(root, "library.sqlite3");

    seedDatabase(databasePath, seedProxy(root, "asset_short_party"));
    const database = new DatabaseSync(databasePath);

    try {
      for (let index = 0; index < 240; index += 1) {
        const id = `asset_long_set_${String(index).padStart(3, "0")}`;

        insertAsset(database, {
          durationSeconds: 18,
          id,
          metadata: {
            scene_cut_count: 4,
            source_id: `long-set-${index}`,
          },
          motion: 0.22,
          providerId: "local-folder",
          proxyPath: seedProxy(root, id),
          qualityScore: 0.9,
          title: `Long Set Warehouse Dance Clip ${index}`,
        });
      }
    } finally {
      database.close();
    }

    const playlist = loadRemoteLibraryPlaylist({
      runtimeRoot: root,
      remote: {} as RemoteServer,
      mediaUrlForAsset: (_remote, assetId, kind) =>
        `media://${assetId}/${kind}`,
      limit: 240,
      options: { expandSegments: false },
    });

    expect(playlist.clips).toHaveLength(240);
  }, 15_000);
});

function seedProxy(root: string, assetId: string): string {
  const assetRoot = path.join(root, "cache", "assets", assetId);
  const proxyPath = path.join(assetRoot, "proxy.mp4");

  fs.mkdirSync(assetRoot, { recursive: true });
  fs.writeFileSync(proxyPath, "remote loader proxy", { mode: 0o600 });

  return proxyPath;
}

function seedDatabase(databasePath: string, proxyPath: string): void {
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

    insertAsset(database, {
      durationSeconds: 16,
      id: "asset_short_party",
      metadata: { scene_cut_count: 0 },
      motion: 0.12,
      providerId: "pexels",
      qualityScore: 0.8,
      proxyPath,
      title: "Pexels punk in leather jacket dancing",
    });
    insertAsset(database, {
      durationSeconds: 12,
      id: "asset_tiny_loop",
      metadata: { scene_cut_count: 0 },
      motion: 0.13,
      providerId: "pixabay",
      qualityScore: 0.8,
      proxyPath,
      title: "Pixabay tiny dance loop",
    });
  } finally {
    database.close();
  }
}

function insertAsset(
  database: DatabaseSync,
  asset: {
    durationSeconds: number;
    id: string;
    metadata: Record<string, unknown>;
    motion: number;
    providerId: string;
    proxyPath: string;
    qualityScore: number;
    title: string;
  },
): void {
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
      asset.id,
      asset.title,
      asset.providerId,
      "ready",
      asset.durationSeconds,
      asset.motion,
      0.7,
      asset.qualityScore,
      asset.proxyPath,
      JSON.stringify(asset.metadata),
    );
}
