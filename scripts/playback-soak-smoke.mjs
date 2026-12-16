#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const {
  createInitialPlayerState,
  reducePlayerState,
} = require("../dist-electron/playerState.js");

const SWITCH_COUNT = 24;
const RECENT_WINDOW = 12;

const originalRandom = Math.random;

try {
  Math.random = seededRandom(7);
  const report = runPlaybackSoak();
  console.log(JSON.stringify(report, null, 2));
} finally {
  Math.random = originalRandom;
}

function runPlaybackSoak() {
  let state = createInitialPlayerState(numberedClips(48));
  state = reducePlayerState(state, {
    displayId: 1,
    open: true,
    type: "mark-output-open",
  });
  state = reducePlayerState(state, {
    settings: {
      enabled: true,
      intervalBeats: 16,
      maxClipLoops: 3,
      shuffle: true,
    },
    type: "set-scheduler-settings",
  });

  const scheduler = runSchedulerSoak(state);
  state = scheduler.state;
  const workflow = runPlaylistWorkflow(state);
  const reset = runNewSessionReset(workflow.state);

  return {
    ok: true,
    initialPlaylistCount: 48,
    reset,
    scheduler: scheduler.report,
    workflow: workflow.report,
  };
}

function runSchedulerSoak(initialState) {
  let state = initialState;
  const events = [];
  const recentClipIds = [];
  const recentAssetIds = [];

  for (let index = 0; index < SWITCH_COUNT; index += 1) {
    const beatIndex = (index + 1) * 16;
    const before = state.selectedClipId;
    state = reducePlayerState(
      state,
      schedulerSwitchCommand({
        beatIndex,
        nextSwitchBeat: beatIndex + 16,
      }),
    );
    const selected = selectedClip(state);
    assert(selected, `scheduler switch ${index + 1} did not select a clip`);
    assert.notEqual(
      selected.id,
      before,
      `scheduler switch ${index + 1} repeated active clip`,
    );
    assert.equal(
      state.visual.switchCount,
      index + 1,
      "visual switch count did not advance",
    );
    assert.equal(
      state.hardening.session.schedulerSwitches,
      index + 1,
      "hardening scheduler switch count did not advance",
    );

    const assetId = selected.assetId ?? selected.id;
    const duplicateClip = recentClipIds.includes(selected.id);
    const duplicateAsset = recentAssetIds.includes(assetId);
    assert.equal(duplicateClip, false, "recent clip repeated during shuffle");
    assert.equal(duplicateAsset, false, "recent asset repeated during shuffle");

    recentClipIds.unshift(selected.id);
    recentClipIds.splice(RECENT_WINDOW);
    recentAssetIds.unshift(assetId);
    recentAssetIds.splice(RECENT_WINDOW);
    events.push({
      activeLayer: state.activeLayer,
      assetId,
      beatIndex,
      clipId: selected.id,
      switchCount: state.visual.switchCount,
    });
  }

  const duplicate = reducePlayerState(
    state,
    schedulerSwitchCommand({
      beatIndex: SWITCH_COUNT * 16,
      nextSwitchBeat: SWITCH_COUNT * 16 + 16,
    }),
  );
  assert.equal(
    duplicate.visual.switchCount,
    state.visual.switchCount,
    "duplicate scheduler switch changed switch count",
  );
  assert.equal(
    duplicate.selectedClipId,
    state.selectedClipId,
    "duplicate scheduler switch changed selection",
  );

  return {
    report: {
      duplicateSwitchIgnored: true,
      events,
      outputOpen: state.outputOpen,
      recentWindow: RECENT_WINDOW,
      schedulerSwitches: state.hardening.session.schedulerSwitches,
      switchCount: state.visual.switchCount,
    },
    state,
  };
}

function runPlaylistWorkflow(initialState) {
  let state = initialState;
  const libraryClips = numberedClips(6, {
    idPrefix: "library",
    providerId: "local-folder",
    titlePrefix: "Library Warehouse Clip",
  });
  const searchResults = state.playlist.filter((clip) =>
    clip.title.toLowerCase().includes("warehouse"),
  );
  assert(searchResults.length >= 12, "playlist search returned too few clips");

  const manualClip = state.playlist[10];
  state = reducePlayerState(state, {
    clipId: manualClip.id,
    type: "play-clip",
  });
  assert.equal(state.selectedClipId, manualClip.id, "manual play failed");

  const afterManual = state.selectedClipId;
  state = reducePlayerState(state, { type: "next" });
  assert.notEqual(
    state.selectedClipId,
    afterManual,
    "manual next did not move",
  );
  const afterNext = state.selectedClipId;
  state = reducePlayerState(state, { type: "previous" });
  assert.notEqual(state.selectedClipId, afterNext, "previous did not move");

  const lastClip = state.playlist.at(-1);
  assert(lastClip, "playlist unexpectedly empty before reorder");
  state = reducePlayerState(state, {
    beforeClipId: state.playlist[0].id,
    clipId: lastClip.id,
    type: "reorder-playlist",
  });
  assert.equal(state.playlist[0].id, lastClip.id, "reorder did not move clip");

  const activeBeforeQueue = state.layers[state.activeLayer].clipId;
  const queuedNext = libraryClips[0];
  state = reducePlayerState(state, {
    clip: queuedNext,
    type: "queue-clip-next",
  });
  assertClipAfterActive(state, activeBeforeQueue, queuedNext.id);

  const batchClips = libraryClips.slice(1, 4);
  state = reducePlayerState(state, {
    clips: batchClips,
    type: "queue-clips-next",
  });
  assert(
    batchClips.every((clip) =>
      state.playlist.some((queued) => queued.id === clip.id),
    ),
    "batch queue did not add every clip",
  );

  const countBeforeDuplicate = state.playlist.length;
  state = reducePlayerState(state, {
    clip: {
      ...queuedNext,
      id: "library-duplicate-alias",
      title: `${queuedNext.title} duplicate alias`,
    },
    type: "enqueue-clip",
  });
  assert.equal(
    state.playlist.length,
    countBeforeDuplicate,
    "duplicate asset was added to playlist",
  );

  state = reducePlayerState(state, {
    clipIds: batchClips.slice(0, 2).map((clip) => clip.id),
    type: "remove-clips",
  });
  assert(
    batchClips
      .slice(0, 2)
      .every((clip) => !state.playlist.some((queued) => queued.id === clip.id)),
    "multi-remove left selected clips in playlist",
  );

  state = reducePlayerState(state, {
    clipId: queuedNext.id,
    type: "remove-clip",
  });
  assert(
    !state.playlist.some((queued) => queued.id === queuedNext.id),
    "single remove left clip in playlist",
  );
  assert(
    libraryClips.some((clip) => clip.id === queuedNext.id),
    "library source was mutated by playlist removal",
  );
  assertNoDuplicateAssets(state.playlist);

  return {
    report: {
      batchQueuedCount: batchClips.length,
      duplicatePrevented: true,
      finalPlaylistCount: state.playlist.length,
      libraryPreservedAfterPlaylistRemoval: true,
      manualPlayClipId: manualClip.id,
      multiRemoveCount: 2,
      reorderedClipId: lastClip.id,
      searchResultCount: searchResults.length,
      singleRemoveCount: 1,
    },
    state,
  };
}

function runNewSessionReset(initialState) {
  const state = reducePlayerState(initialState, {
    libraryStatus: {
      activeSource: "library",
      discoveryStatus: "idle",
      duplicateCount: 0,
      errorCount: 0,
      networkRequired: false,
      readyCount: 0,
    },
    playlist: [],
    type: "replace-playlist",
  });

  assert.equal(state.playlist.length, 0, "new session kept playlist clips");
  assert.equal(state.selectedClipId, null, "new session kept selected clip");
  assert.equal(state.layers.A.clipId, null, "new session kept layer A clip");
  assert.equal(state.layers.B.clipId, null, "new session kept layer B clip");

  return {
    layersCleared: true,
    playlistCount: state.playlist.length,
    selectedClipId: state.selectedClipId,
  };
}

function numberedClips(count, options = {}) {
  const idPrefix = options.idPrefix ?? "clip";
  const providerId = options.providerId ?? "youtube";
  const titlePrefix = options.titlePrefix ?? "Warehouse Crowd Clip";

  return Array.from({ length: count }, (_, index) => ({
    assetDurationSeconds: 12 + (index % 8),
    assetId: `${idPrefix}-asset-${index}`,
    durationSeconds: 12 + (index % 8),
    id: `${idPrefix}-${index}`,
    providerId,
    qualityScore: 0.72 + (index % 5) * 0.03,
    segmentMotion: 0.18 + (index % 4) * 0.04,
    source: "provider",
    src: `media://${idPrefix}/${index}`,
    tags: ["party", "crowd", "dance", "warehouse"],
    title: `${titlePrefix} ${index}`,
  }));
}

function schedulerSwitchCommand({ beatIndex, nextSwitchBeat }) {
  return {
    beatIndex,
    crossfadeMs: 500,
    frame: {
      atMs: beatIndex * 500,
      beatIndex,
      bpm: 128,
      confidence: 0.97,
      mode: "locked",
      phase: 0,
      uniforms: {
        bloom: 0.35,
        contrast: 1.08,
        energy: 0.64,
        flash: 0.06,
        high: 0.22,
        hueRotateDeg: 4,
        low: 0.58,
        mid: 0.42,
        pulse: 0.75,
        saturation: 1.1,
      },
    },
    nextSwitchBeat,
    playbackRates: { A: 1, B: 1 },
    reason: "Playback soak quantized switch.",
    type: "scheduler-switch",
  };
}

function selectedClip(state) {
  return (
    state.playlist.find((clip) => clip.id === state.selectedClipId) ?? null
  );
}

function assertClipAfterActive(state, activeClipId, queuedClipId) {
  const activeIndex = state.playlist.findIndex(
    (clip) => clip.id === activeClipId,
  );
  const queuedIndex = state.playlist.findIndex(
    (clip) => clip.id === queuedClipId,
  );

  assert(activeIndex >= 0, "active clip missing after queue-next");
  assert.equal(
    queuedIndex,
    activeIndex + 1,
    "queue-next did not place clip after active clip",
  );
}

function assertNoDuplicateAssets(playlist) {
  const assetIds = playlist
    .map((clip) => clip.assetId)
    .filter((assetId) => typeof assetId === "string" && assetId.length > 0);
  assert.equal(
    new Set(assetIds).size,
    assetIds.length,
    "playlist contains duplicate assets",
  );
}

function seededRandom(seed) {
  let state = seed >>> 0;

  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}
