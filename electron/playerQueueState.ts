import type {
  LayerKey,
  MediaClip,
  PlayerState,
  SchedulerSettings,
  TelemetryEvent,
  VideoLayerState,
} from "./playerState";
import {
  findDuplicatePlaylistClip,
  uniquePlaylistClips,
} from "./playlistDedupe";
import { prunePlaybackHistory, recordPlaybackHistory } from "./playbackHistory";
import { mergeQueuedClipMetadata } from "./playerQueueMetadata";
import {
  nextQueueTarget,
  placeQueuedBlockAfterActive,
} from "./playerQueuePosition";

const targetBeatCandidates = [
  8, 16, 24, 32, 48, 64, 96, 128, 192, 256, 512,
] as const;
const MAX_REPLACEMENT_CLIPS_PER_ASSET = 1;

type QueueHelpers = {
  appendLog: (
    state: PlayerState,
    level: TelemetryEvent["level"],
    message: string,
  ) => PlayerState;
  createLayerState: (key: LayerKey, clipId: string | null) => VideoLayerState;
};

export function playClipFromQueue(
  state: PlayerState,
  clipId: string,
  helpers: QueueHelpers,
): PlayerState {
  const clip = state.playlist.find((item) => item.id === clipId);

  if (!clip) {
    return helpers.appendLog(
      state,
      "warn",
      `Cannot play unknown clip: ${clipId}`,
    );
  }

  if (state.layers[state.activeLayer].clipId === clip.id) {
    return helpers.appendLog(
      recordPlaybackHistory(
        armManualScheduler({
          ...state,
          playing: true,
          selectedClipId: clip.id,
        }),
        clip,
      ),
      "info",
      `Playing ${clip.title}.`,
    );
  }

  const nextLayer: LayerKey = state.activeLayer === "A" ? "B" : "A";

  return helpers.appendLog(
    recordPlaybackHistory(
      armManualScheduler({
        ...state,
        playing: true,
        selectedClipId: clip.id,
        activeLayer: nextLayer,
        crossfade: nextLayer === "B" ? 1 : 0,
        layers: {
          ...state.layers,
          [nextLayer]: helpers.createLayerState(nextLayer, clip.id),
        },
        hardening: {
          ...state.hardening,
          session: {
            ...state.hardening.session,
            clipsPlayed: state.hardening.session.clipsPlayed + 1,
          },
        },
      }),
      clip,
    ),
    "info",
    `Playing ${clip.title} on Layer ${nextLayer}.`,
  );
}

export function armManualScheduler(
  state: PlayerState,
  options: { playlistAnchorClipId?: string | null } = {},
): PlayerState {
  const activeClip = state.playlist.find(
    (clip) => clip.id === state.layers[state.activeLayer].clipId,
  );
  const playlistAnchorClipId =
    "playlistAnchorClipId" in options
      ? (options.playlistAnchorClipId ?? null)
      : (activeClip?.id ?? null);
  const beatIndex = Math.max(0, Math.floor(state.visual.frame.beatIndex));
  const intervalBeats = manualSwitchIntervalBeats(
    activeClip ?? null,
    state.visual.frame.bpm,
    state.visual.settings,
  );

  return {
    ...state,
    visual: {
      ...state.visual,
      playlistAnchorClipId,
      lastSwitchBeat: beatIndex,
      nextSwitchBeat: beatIndex + intervalBeats,
    },
  };
}

function manualSwitchIntervalBeats(
  clip: MediaClip | null,
  bpm: number | null,
  settings: SchedulerSettings,
): number {
  if (!clip || !bpm || bpm <= 0 || clip.durationSeconds <= 0) {
    return settings.intervalBeats;
  }

  const targetBeats = manualTargetBeatsForClip(clip, bpm, settings);
  const loopsBeforeInterval = Math.max(
    1,
    Math.floor(settings.intervalBeats / targetBeats),
  );
  const loops = Math.min(settings.maxClipLoops, loopsBeforeInterval);

  return Math.max(4, Math.min(settings.intervalBeats, targetBeats * loops));
}

function manualTargetBeatsForClip(
  clip: MediaClip,
  bpm: number,
  settings: SchedulerSettings,
): number {
  const best = targetBeatCandidates
    .map((targetBeats) => {
      const targetSeconds = (targetBeats * 60) / bpm;
      const rawPlaybackRate = clip.durationSeconds / targetSeconds;
      const outOfBoundsPenalty =
        rawPlaybackRate < settings.minPlaybackRate ||
        rawPlaybackRate > settings.maxPlaybackRate
          ? 1
          : 0;

      return {
        score: Math.abs(Math.log(rawPlaybackRate)) + outOfBoundsPenalty,
        targetBeats,
      };
    })
    .reduce((currentBest, candidate) =>
      candidate.score < currentBest.score ? candidate : currentBest,
    );

  return best.targetBeats;
}

export function removeClipFromQueue(
  state: PlayerState,
  clipId: string,
  helpers: QueueHelpers,
): PlayerState {
  const removedClip = state.playlist.find((clip) => clip.id === clipId);

  if (!removedClip) {
    return helpers.appendLog(
      state,
      "warn",
      `Cannot remove unknown clip: ${clipId}`,
    );
  }

  const playlist = state.playlist.filter((clip) => clip.id !== clipId);
  const fallbackClipId = firstPlayableClipId(playlist);
  const nextState = {
    ...state,
    playlist,
    selectedClipId:
      state.selectedClipId === clipId ? fallbackClipId : state.selectedClipId,
    visual: {
      ...state.visual,
      playlistAnchorClipId:
        state.visual.playlistAnchorClipId === clipId
          ? fallbackClipId
          : state.visual.playlistAnchorClipId,
    },
    layers: {
      A: remapLayer(state.layers.A, clipId, fallbackClipId, helpers),
      B: remapLayer(state.layers.B, clipId, fallbackClipId, helpers),
    },
    controls: {
      ...state.controls,
      bannedClipIds: state.controls.bannedClipIds.filter((id) => id !== clipId),
    },
  };

  return helpers.appendLog(
    prunePlaybackHistory(ensureActiveLayerHasClip(nextState), playlist),
    "info",
    `Removed ${removedClip.title} from queue.`,
  );
}

export function removeClipsFromQueue(
  state: PlayerState,
  clipIds: string[],
  helpers: QueueHelpers,
): PlayerState {
  const removeIds = new Set(clipIds.filter(Boolean));
  const removedClips = state.playlist.filter((clip) => removeIds.has(clip.id));

  if (!removedClips.length) {
    return helpers.appendLog(state, "warn", "Cannot remove unknown clips.");
  }

  const playlist = state.playlist.filter((clip) => !removeIds.has(clip.id));
  const fallbackClipId = firstPlayableClipId(playlist);
  const nextState = {
    ...state,
    playlist,
    selectedClipId: removeIds.has(state.selectedClipId ?? "")
      ? fallbackClipId
      : state.selectedClipId,
    visual: {
      ...state.visual,
      playlistAnchorClipId: removeIds.has(
        state.visual.playlistAnchorClipId ?? "",
      )
        ? fallbackClipId
        : state.visual.playlistAnchorClipId,
    },
    layers: {
      A: remapLayerBatch(state.layers.A, removeIds, fallbackClipId, helpers),
      B: remapLayerBatch(state.layers.B, removeIds, fallbackClipId, helpers),
    },
    controls: {
      ...state.controls,
      bannedClipIds: state.controls.bannedClipIds.filter(
        (id) => !removeIds.has(id),
      ),
    },
  };

  return helpers.appendLog(
    prunePlaybackHistory(ensureActiveLayerHasClip(nextState), playlist),
    "info",
    `Removed ${removedClips.length} clips from queue.`,
  );
}

export function reorderPlaylist(
  state: PlayerState,
  clipId: string,
  beforeClipId: string | null,
  helpers: Pick<QueueHelpers, "appendLog">,
): PlayerState {
  const clip = state.playlist.find((item) => item.id === clipId);

  if (!clip) {
    return helpers.appendLog(
      state,
      "warn",
      `Cannot reorder unknown clip: ${clipId}`,
    );
  }

  if (beforeClipId === clipId) {
    return state;
  }

  const withoutClip = state.playlist.filter((item) => item.id !== clipId);
  const insertIndex =
    beforeClipId === null
      ? withoutClip.length
      : withoutClip.findIndex((item) => item.id === beforeClipId);

  if (insertIndex < 0) {
    return helpers.appendLog(
      state,
      "warn",
      `Cannot reorder before unknown clip: ${beforeClipId}`,
    );
  }

  return helpers.appendLog(
    {
      ...state,
      playlist: [
        ...withoutClip.slice(0, insertIndex),
        clip,
        ...withoutClip.slice(insertIndex),
      ],
    },
    "info",
    `Moved ${clip.title} in playlist.`,
  );
}

export function replacePlaylist(
  state: PlayerState,
  playlist: MediaClip[],
  libraryStatus: PlayerState["controls"]["libraryStatus"],
  helpers: QueueHelpers,
): PlayerState {
  const dedupedPlaylist = uniquePlaylistClips(playlist, {
    maxClipsPerAsset: MAX_REPLACEMENT_CLIPS_PER_ASSET,
  });
  const clipIds = new Set(dedupedPlaylist.map((clip) => clip.id));
  const firstClip = dedupedPlaylist[0] ?? null;
  const secondClip = dedupedPlaylist[1] ?? firstClip;
  const retainsLayerA = Boolean(
    state.layers.A.clipId && clipIds.has(state.layers.A.clipId),
  );
  const layerA = retainsLayerA
    ? state.layers.A
    : helpers.createLayerState("A", firstClip?.id ?? null);
  const retainsLayerB = Boolean(
    state.layers.B.clipId &&
    clipIds.has(state.layers.B.clipId) &&
    state.layers.B.clipId !== layerA.clipId,
  );
  const layerB = retainsLayerB
    ? state.layers.B
    : helpers.createLayerState(
        "B",
        replacementLayerClipId(dedupedPlaylist, layerA.clipId, secondClip),
      );
  const activeLayer = preservesActiveLayer(
    state.activeLayer,
    retainsLayerA,
    retainsLayerB,
  )
    ? state.activeLayer
    : "A";
  const selectedClipId =
    state.selectedClipId && clipIds.has(state.selectedClipId)
      ? state.selectedClipId
      : (layerClipId(activeLayer, layerA, layerB) ?? firstClip?.id ?? null);
  const playlistAnchorClipId =
    state.visual.playlistAnchorClipId &&
    clipIds.has(state.visual.playlistAnchorClipId)
      ? state.visual.playlistAnchorClipId
      : selectedClipId;
  const sourceLabel =
    libraryStatus.activeSource === "library" ? "library" : "empty library";

  return helpers.appendLog(
    prunePlaybackHistory(
      {
        ...state,
        playlist: dedupedPlaylist,
        selectedClipId,
        crossfade:
          activeLayer === state.activeLayer
            ? state.crossfade
            : activeLayer === "B"
              ? 1
              : 0,
        activeLayer,
        visual: {
          ...state.visual,
          playlistAnchorClipId,
        },
        layers: {
          A: layerA,
          B: layerB,
        },
        controls: {
          ...state.controls,
          bannedClipIds: state.controls.bannedClipIds.filter((clipId) =>
            clipIds.has(clipId),
          ),
          libraryStatus,
        },
      },
      dedupedPlaylist,
    ),
    "info",
    `Loaded ${dedupedPlaylist.length} clips from ${sourceLabel}.`,
  );
}

export function enqueueClip(
  state: PlayerState,
  clip: MediaClip,
  helpers: Pick<QueueHelpers, "appendLog">,
): PlayerState {
  const queuedClip = findDuplicatePlaylistClip(state.playlist, clip);

  if (queuedClip) {
    return helpers.appendLog(
      mergeQueuedClipMetadata(state, queuedClip.id, clip),
      "info",
      `${clip.title} is already queued.`,
    );
  }

  return helpers.appendLog(
    {
      ...state,
      playlist: [...state.playlist, clip],
      selectedClipId: state.selectedClipId ?? clip.id,
    },
    "info",
    `Queued ${clip.title}.`,
  );
}

export function playLibraryClip(
  state: PlayerState,
  clip: MediaClip,
  helpers: QueueHelpers,
): PlayerState {
  const queued = ensureClipQueued(state, clip, helpers);

  return playClipFromQueue(queued.state, queued.clipId, helpers);
}

export function queueClipNext(
  state: PlayerState,
  clip: MediaClip,
  helpers: Pick<QueueHelpers, "appendLog">,
): PlayerState {
  const queued = ensureClipQueued(state, clip, helpers);
  const target = nextQueueTarget(queued.state, queued.clipId);

  if (!target) {
    return queued.state;
  }

  return reorderPlaylist(
    queued.state,
    queued.clipId,
    target.beforeClipId,
    helpers,
  );
}

export function queueClipsNext(
  state: PlayerState,
  clips: MediaClip[],
  helpers: Pick<QueueHelpers, "appendLog">,
): PlayerState {
  let nextState = state;
  const queuedIds: string[] = [];

  for (const clip of uniquePlaylistClips(clips)) {
    const duplicate = findDuplicatePlaylistClip(nextState.playlist, clip);
    const queued = ensureClipQueued(nextState, clip, helpers);
    nextState = queued.state;

    if (!duplicate) {
      queuedIds.push(queued.clipId);
    }
  }

  if (!queuedIds.length) {
    return helpers.appendLog(nextState, "info", "Selected clips are queued.");
  }

  return helpers.appendLog(
    placeQueuedBlockAfterActive(nextState, queuedIds),
    "info",
    `Queued ${queuedIds.length} clips.`,
  );
}

function ensureClipQueued(
  state: PlayerState,
  clip: MediaClip,
  helpers: Pick<QueueHelpers, "appendLog">,
): { clipId: string; state: PlayerState } {
  const queuedClip = findDuplicatePlaylistClip(state.playlist, clip);

  if (queuedClip) {
    return {
      clipId: queuedClip.id,
      state: mergeQueuedClipMetadata(state, queuedClip.id, clip),
    };
  }

  return {
    clipId: clip.id,
    state: helpers.appendLog(
      {
        ...state,
        playlist: [...state.playlist, clip],
        selectedClipId: state.selectedClipId ?? clip.id,
      },
      "info",
      `Queued ${clip.title}.`,
    ),
  };
}

function firstPlayableClipId(playlist: MediaClip[]): string | null {
  return playlist.find((clip) => clip.source !== "diagnostic")?.id ?? null;
}

function replacementLayerClipId(
  playlist: MediaClip[],
  excludedClipId: string | null,
  fallbackClip: MediaClip | null,
): string | null {
  return (
    playlist.find((clip) => clip.id !== excludedClipId)?.id ??
    fallbackClip?.id ??
    null
  );
}

function preservesActiveLayer(
  preferredLayer: LayerKey,
  retainsLayerA: boolean,
  retainsLayerB: boolean,
): boolean {
  return (
    (preferredLayer === "A" && retainsLayerA) ||
    (preferredLayer === "B" && retainsLayerB)
  );
}

function layerClipId(
  layer: LayerKey,
  layerA: VideoLayerState,
  layerB: VideoLayerState,
): string | null {
  return layer === "A" ? layerA.clipId : layerB.clipId;
}

function remapLayer(
  layer: VideoLayerState,
  removedClipId: string,
  fallbackClipId: string | null,
  helpers: QueueHelpers,
): VideoLayerState {
  return layer.clipId === removedClipId
    ? helpers.createLayerState(layer.key, fallbackClipId)
    : layer;
}

function remapLayerBatch(
  layer: VideoLayerState,
  removedClipIds: Set<string>,
  fallbackClipId: string | null,
  helpers: QueueHelpers,
): VideoLayerState {
  return layer.clipId && removedClipIds.has(layer.clipId)
    ? helpers.createLayerState(layer.key, fallbackClipId)
    : layer;
}

function ensureActiveLayerHasClip(state: PlayerState): PlayerState {
  if (state.layers[state.activeLayer].clipId) {
    return state;
  }

  const nextLayer: LayerKey = state.activeLayer === "A" ? "B" : "A";

  return state.layers[nextLayer].clipId
    ? { ...state, activeLayer: nextLayer, crossfade: nextLayer === "B" ? 1 : 0 }
    : state;
}
