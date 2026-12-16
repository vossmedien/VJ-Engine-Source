import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import { afterEach, describe, expect, it } from "vitest";
import { loadLibraryPlaylist } from "./library";
import {
  createInitialPlayerState,
  type PlayerCommand,
  reducePlayerState,
} from "./playerState";

const temporaryRoots: string[] = [];

describe("track library scheduler integration", () => {
  afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it("plays discovered library clips that match the active track context", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-track-library-"));
    temporaryRoots.push(root);
    seedTrackLibrary(path.join(root, "library.sqlite3"), root);

    const library = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: false,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    let state = reducePlayerState(createInitialPlayerState(library.clips), {
      type: "set-track-context",
      context: {
        artist: "DJ Summary",
        bpm: 132,
        contextSummary: "industrial warehouse crowd with a euphoric release",
        contextSource: "lyrics-summary",
        genre: "Dark Techno",
        id: "context-release",
        lyricsSummary: "tense build-up and euphoric release",
        searchTerm:
          "Release Track DJ Summary Dark Techno 132 bpm club crowd footage",
        title: "Release Track",
      },
    });

    state = reducePlayerState(state, schedulerSwitchCommand());

    expect(
      library.clips.find((clip) => clip.id === "asset_release_match"),
    ).toMatchObject({
      bpm: 132,
      contextText: expect.stringContaining("Release Track"),
    });
    expect(state.selectedClipId).toBe("asset_release_match");
  });

  it("uses normalized track links when selecting clips for the current song", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-track-links-"));
    temporaryRoots.push(root);
    seedTrackLibrary(path.join(root, "library.sqlite3"), root);

    const library = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: false,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    let state = reducePlayerState(createInitialPlayerState(library.clips), {
      type: "set-track-context",
      context: {
        id: "context-linked",
        title: "Linked Track",
        trackId: "spotify:track:linked",
      },
    });

    state = reducePlayerState(state, schedulerSwitchCommand());

    expect(
      library.clips.find((clip) => clip.id === "asset_track_link_only"),
    ).toMatchObject({
      trackIds: expect.arrayContaining(["spotify:track:linked"]),
      trackLinks: [
        expect.objectContaining({
          canonicalTrackId: "track:linked",
          automatic: true,
          manual: false,
          trackIds: expect.arrayContaining(["spotify:track:linked"]),
        }),
      ],
    });
    expect(state.selectedClipId).toBe("asset_track_link_only");
  });

  it("keeps recent current-track clips out of immediate reuse", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-track-recent-"));
    temporaryRoots.push(root);
    seedTrackLibrary(path.join(root, "library.sqlite3"), root);

    const library = loadLibraryPlaylist({
      runtimeRoot: root,
      expandSegments: false,
      playlistSafeOnly: false,
      mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
    });
    let state = reducePlayerState(createInitialPlayerState(library.clips), {
      type: "set-track-context",
      context: {
        id: "context-linked",
        title: "Linked Track",
        trackId: "spotify:track:linked",
      },
    });

    state = reducePlayerState(state, schedulerSwitchCommand());
    expect(state.selectedClipId).toBe("asset_track_link_only");

    state = reducePlayerState(state, {
      type: "play-clip",
      clipId: "asset_opening",
    });
    state = reducePlayerState(state, {
      type: "play-clip",
      clipId: "asset_wrong_context",
    });
    state = reducePlayerState(state, schedulerSwitchCommand(256));

    expect(state.selectedClipId).toBe("asset_release_match");
  });
});

function seedTrackLibrary(databasePath: string, root: string): void {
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
      CREATE TABLE canonical_tracks (
        id TEXT PRIMARY KEY,
        canonical_key TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        artist TEXT NOT NULL
      );
      CREATE TABLE track_identifiers (
        canonical_track_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        identifier_type TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (provider, identifier_type, value)
      );
      CREATE TABLE visual_asset_links (
        canonical_track_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        source TEXT NOT NULL,
        match_score REAL NOT NULL DEFAULT 1,
        created_from TEXT,
        context_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (canonical_track_id, asset_id, source)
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
    insertAsset(database, seedProxy(root, "asset_opening"), {
      id: "asset_opening",
      metadata: { scene_cut_count: 8 },
      qualityScore: 0.95,
      title: "Opening Neutral Clip",
    });
    insertAsset(database, seedProxy(root, "asset_wrong_context"), {
      id: "asset_wrong_context",
      metadata: {
        provider: {
          metadata: "sea coast waves mallorca nature ocean calm water",
        },
        scene_cut_count: 8,
      },
      qualityScore: 0.9,
      title: "Wrong Calm Clip",
    });
    insertAsset(database, seedProxy(root, "asset_release_match"), {
      id: "asset_release_match",
      metadata: {
        provider: {
          metadata: {
            track_context: {
              artist: "DJ Summary",
              bpm: 132,
              contextSummary:
                "industrial warehouse crowd with a euphoric release",
              contextSource: "lyrics-summary",
              genre: "Dark Techno",
              title: "Release Track",
            },
          },
        },
        scene_cut_count: 8,
      },
      qualityScore: 0.8,
      title: "Discovered Crowd Clip",
    });
    insertAsset(database, seedProxy(root, "asset_track_link_only"), {
      id: "asset_track_link_only",
      metadata: { scene_cut_count: 8 },
      qualityScore: 0.3,
      title: "Prepared Track Clip",
    });
    database.exec(`
      INSERT INTO canonical_tracks (id, canonical_key, title, artist)
      VALUES ('track:linked', 'track:linked', 'Linked Track', 'Artist');
      INSERT INTO track_identifiers (
        canonical_track_id, provider, identifier_type, value
      ) VALUES ('track:linked', 'spotify', 'id', 'spotify:track:linked');
      INSERT INTO visual_asset_links (
        canonical_track_id, asset_id, source, match_score, context_json
      ) VALUES (
        'track:linked', 'asset_track_link_only',
        'ai-google:event-mode', 1, '{}'
      );
    `);
  } finally {
    database.close();
  }
}

function insertAsset(
  database: DatabaseSync,
  proxyPath: string,
  asset: {
    id: string;
    metadata: Record<string, unknown>;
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
      VALUES (?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?)
      `,
    )
    .run(
      asset.id,
      asset.title,
      "youtube",
      90,
      0.08,
      0.7,
      asset.qualityScore,
      proxyPath,
      JSON.stringify(asset.metadata),
    );
}

function seedProxy(root: string, assetId: string): string {
  const proxyPath = path.join(root, "cache", "assets", assetId, "proxy.mp4");
  fs.mkdirSync(path.dirname(proxyPath), { recursive: true });
  fs.writeFileSync(proxyPath, `video-${assetId}`);
  return proxyPath;
}

function schedulerSwitchCommand(beatIndex = 128): PlayerCommand {
  return {
    beatIndex,
    crossfadeMs: 1800,
    frame: {
      atMs: 12_000,
      beatIndex,
      bpm: 132,
      confidence: 0.9,
      mode: "locked",
      phase: 0,
      uniforms: {
        bloom: 0.3,
        contrast: 1.05,
        energy: 0.6,
        flash: 0.05,
        high: 0.2,
        hueRotateDeg: 0,
        low: 0.5,
        mid: 0.3,
        pulse: 0.7,
        saturation: 1.1,
      },
    },
    nextSwitchBeat: 256,
    playbackRates: { A: 1, B: 1 },
    reason: "Track library scheduler integration switch.",
    type: "scheduler-switch",
  };
}
