import fs from "node:fs/promises";
import path from "node:path";
import { loadLibraryPlaylist } from "../dist-electron/library.js";
import {
  createInitialPlayerState,
  reducePlayerState,
} from "../dist-electron/playerState.js";
import { DatabaseSync } from "../dist-electron/sqliteDatabase.js";
import { resolveNativeCommand } from "./native-tool-command.mjs";
import { run } from "./run-command.mjs";

export function seedKnownTracks(dataDir, trackFixtures) {
  const database = new DatabaseSync(path.join(dataDir, "library.sqlite3"));
  try {
    const insertCanonical = database.prepare(`
      INSERT INTO canonical_tracks (
        id, canonical_key, title, artist, metadata_provenance_json
      ) VALUES (?, ?, ?, ?, ?)
    `);
    const insertIdentifier = database.prepare(`
      INSERT INTO track_identifiers (
        canonical_track_id, provider, identifier_type, value
      ) VALUES (?, 'spotify', 'track-id', ?)
    `);
    for (const fixture of trackFixtures) {
      insertCanonical.run(
        fixture.canonicalTrackId,
        fixture.key,
        fixture.title,
        fixture.artist,
        JSON.stringify([fixture.key]),
      );
      insertIdentifier.run(fixture.canonicalTrackId, fixture.providerTrackId);
    }
  } finally {
    database.close();
  }
}

export async function generateDistinctUnlinkedVideo(outputPath) {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await run(
    resolveNativeCommand("ffmpeg"),
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "mandelbrot=size=480x270:rate=30:start_x=-0.743:start_y=-0.132:start_scale=3:end_scale=0.4",
      "-t",
      "3",
      "-vf",
      "format=yuv420p",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "27",
      outputPath,
    ],
    { stdio: "ignore", timeoutMs: 30_000 },
  );
}

export async function migrateRuntime(dataDir) {
  await run("node", [
    "scripts/worker-cli.mjs",
    "-m",
    "vj_engine",
    "migrate",
    "--data-dir",
    dataDir,
  ]);
}

export function selectClipForTrack(dataDir, fixture) {
  const library = loadLibraryPlaylist({
    runtimeRoot: dataDir,
    expandSegments: false,
    playlistSafeOnly: false,
    mediaUrlForAsset: (assetId, kind) => `media://${assetId}/${kind}`,
  });
  let state = reducePlayerState(createInitialPlayerState(library.clips), {
    type: "set-track-context",
    context: {
      artist: fixture.artist,
      id: fixture.canonicalTrackId,
      title: fixture.title,
      trackId: fixture.providerTrackId,
    },
  });
  state = reducePlayerState(state, schedulerSwitchCommand());
  return {
    clipCount: library.clips.length,
    selectedClipId: state.selectedClipId,
  };
}

export function readTrackRows(dataDir, assetId) {
  const database = new DatabaseSync(path.join(dataDir, "library.sqlite3"), {
    readOnly: true,
  });
  try {
    return database
      .prepare(
        `
        SELECT canonical_track_id AS track_id, source, match_score
        FROM visual_asset_links
        WHERE asset_id = ?
        ORDER BY track_id ASC, source ASC
        `,
      )
      .all(assetId);
  } finally {
    database.close();
  }
}

function schedulerSwitchCommand() {
  return {
    beatIndex: 128,
    crossfadeMs: 1800,
    frame: {
      atMs: 12_000,
      beatIndex: 128,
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
    reason: "Manual track links end-to-end smoke.",
    type: "scheduler-switch",
  };
}
