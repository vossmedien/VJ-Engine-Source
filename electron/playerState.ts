import { createInitialRuntimeHardeningState } from "./hardeningState";
import {
  createPlaybackHistory,
  playbackHistoryAssetIds,
  playbackHistoryClipIds,
  recordPlaybackHistory,
} from "./playbackHistory";
import {
  armManualScheduler,
  enqueueClip,
  playClipFromQueue,
  playLibraryClip,
  queueClipNext,
  queueClipsNext,
  removeClipFromQueue,
  removeClipsFromQueue,
  replacePlaylist,
  reorderPlaylist,
} from "./playerQueueState";
import { appendLog, createTelemetryEvent } from "./playerLog";
import { selectContextClip } from "./playerContextMatch";
import { selectLeastRecentClip, selectShuffleClip } from "./playerShuffle";
import {
  applyPartyMode,
  applyProviderToggle,
  recordOutputRecovery,
  updateHardeningRuntime,
  updateWarmupStatus,
} from "./playerHardeningState";
import {
  availablePlayableClips,
  isClipExcluded,
  trackContextLockedClipIds,
} from "./playerPlayableClips";
import {
  clampNumber,
  createInitialVisualSyncState,
  defaultSchedulerSettings,
  nextSwitchBeat,
  normalizePlaybackRates,
  sanitizeSchedulerSettings,
} from "./playerSchedulerSettings";
import type {
  LayerKey,
  MediaClip,
  OperatorControls,
  PlayerCommand,
  PlayerState,
  SchedulerSettings,
  SchedulerTrackContext,
  VideoLayerState,
  VisualStyle,
} from "./playerTypes";
export type {
  LayerKey,
  MediaClip,
  OperatorControls,
  PlayerCommand,
  PlayerState,
  SchedulerSettings,
  SchedulerTrackContext,
  TelemetryEvent,
  VideoLayerState,
  VisualEffectUniforms,
  VisualStyle,
  VisualSyncFrame,
  VisualSyncState,
} from "./playerTypes";
export function samplePlaylist(): MediaClip[] {
  return [];
}
export function createInitialPlayerState(playlist: MediaClip[]): PlayerState {
  const firstClip = playlist[0] ?? null;
  const secondClip = playlist[1] ?? firstClip;

  return {
    playlist,
    selectedClipId: firstClip?.id ?? null,
    playing: true,
    outputOpen: false,
    outputDisplayId: null,
    crossfade: 0,
    activeLayer: "A",
    layers: {
      A: createLayerState("A", firstClip?.id ?? null),
      B: createLayerState("B", secondClip?.id ?? null),
    },
    visual: createInitialVisualSyncState(),
    controls: createInitialOperatorControls(playlist),
    playbackHistory: createPlaybackHistory(firstClip),
    hardening: createInitialRuntimeHardeningState(),
    logs: [createTelemetryEvent("info", "Player state initialized.")],
  };
}
const queueHelpers = { appendLog, createLayerState };
export function reducePlayerState(
  state: PlayerState | undefined,
  command: PlayerCommand,
): PlayerState {
  state = state ?? createInitialPlayerState([]);
  if (!(state as Partial<PlayerState>).hardening) {
    state = { ...state, hardening: createInitialRuntimeHardeningState() };
  }
  state = ensurePlaybackHistoryState(state);

  switch (command.type) {
    case "set-playing":
      return appendLog(
        {
          ...state,
          playing: command.playing,
        },
        "info",
        command.playing ? "Playback started." : "Playback paused.",
      );
    case "select-clip":
      if (!hasClip(state, command.clipId)) {
        return appendLog(
          state,
          "warn",
          `Unknown clip ignored: ${command.clipId}`,
        );
      }
      return {
        ...appendLog(state, "info", `Selected clip ${command.clipId}.`),
        selectedClipId: command.clipId,
      };
    case "assign-layer":
      return assignClipToLayer(state, command.layer, command.clipId);
    case "next":
      return takeNextClip(state);
    case "loop-limit-next":
      return takeFreshNextClip(state);
    case "previous":
      return takePreviousClip(state);
    case "set-crossfade":
      return applyCrossfade(state, command.value);
    case "set-blackout":
      return applyBlackout(state, command.enabled);
    case "set-style":
      return applyStyle(state, command.style);
    case "set-energy":
      return applyEnergy(state, command.value);
    case "set-sensitivity":
      return applySensitivity(state, command.value);
    case "set-track-context":
      return applyTrackContext(state, command.context);
    case "play-clip":
      return playClipFromQueue(state, command.clipId, queueHelpers);
    case "enqueue-clip":
      return enqueueClip(state, command.clip, { appendLog });
    case "play-library-clip":
      return playLibraryClip(state, command.clip, queueHelpers);
    case "queue-clip-next":
      return queueClipNext(state, command.clip, { appendLog });
    case "queue-clips-next":
      return queueClipsNext(state, command.clips, { appendLog });
    case "remove-clip":
      return removeClipFromQueue(state, command.clipId, queueHelpers);

    case "remove-clips":
      return removeClipsFromQueue(state, command.clipIds, queueHelpers);

    case "reorder-playlist":
      return reorderPlaylist(state, command.clipId, command.beforeClipId, {
        appendLog,
      });
    case "set-provider-enabled":
      return applyProviderToggle(state, command.providerId, command.enabled);
    case "ban-current-clip":
      return banCurrentClip(state);
    case "set-party-mode":
      return applyPartyMode(state, command.mode, command.enabled);
    case "update-hardening-runtime":
      return updateHardeningRuntime(state, command);
    case "mark-warmup-status":
      return updateWarmupStatus(state, command);
    case "record-output-recovery":
      return recordOutputRecovery(state, command.reason);
    case "replace-playlist":
      return replacePlaylist(state, command.playlist, command.libraryStatus, {
        appendLog,
        createLayerState,
      });
    case "set-scheduler-settings":
      return applySchedulerSettings(state, command.settings);
    case "scheduler-frame":
      return updateVisualFrame(state, command);
    case "scheduler-switch":
      return applySchedulerSwitch(state, command);
    case "mark-layer-error":
      return {
        ...appendLog(
          state,
          "error",
          `Layer ${command.layer} failed: ${command.message}`,
        ),
        hardening: {
          ...state.hardening,
          session: {
            ...state.hardening.session,
            layerErrors: state.hardening.session.layerErrors + 1,
          },
        },
        layers: {
          ...state.layers,
          [command.layer]: {
            ...state.layers[command.layer],
            status: "error",
            error: command.message,
          },
        },
      };
    case "mark-output-open":
      return appendLog(
        {
          ...state,
          outputOpen: command.open,
          outputDisplayId: command.open ? (command.displayId ?? null) : null,
        },
        "info",
        command.open ? "Output window opened." : "Output window closed.",
      );
  }
}

function createLayerState(
  key: LayerKey,
  clipId: string | null,
): VideoLayerState {
  return {
    key,
    clipId,
    status: clipId ? "ready" : "empty",
    error: null,
  };
}
function createInitialOperatorControls(
  playlist: MediaClip[],
): OperatorControls {
  const playableCount = playlist.filter(
    (clip) => clip.source !== "diagnostic",
  ).length;

  return {
    style: "techno",
    energy: defaultSchedulerSettings.effectIntensity,
    sensitivity: defaultSchedulerSettings.sensitivity,
    blackout: false,
    trackContext: null,
    bannedClipIds: [],
    providers: [
      { id: "local-folder", name: "Local Folder", enabled: true },
      { id: "youtube", name: "YouTube", enabled: false },
      { id: "pexels", name: "Pexels", enabled: false },
      { id: "pixabay", name: "Pixabay", enabled: false },
    ],
    libraryStatus: {
      readyCount: playableCount,
      duplicateCount: 0,
      errorCount: playlist.length - playableCount,
      networkRequired: false,
      discoveryStatus: "idle",
      activeSource: "library",
    },
  };
}
function assignClipToLayer(
  state: PlayerState,
  layer: LayerKey,
  clipId: string,
): PlayerState {
  const clip = state.playlist.find((item) => item.id === clipId);

  if (!clip) {
    return appendLog(state, "warn", `Cannot assign unknown clip: ${clipId}`);
  }

  return appendLog(
    recordPlaybackHistory(
      armManualScheduler({
        ...state,
        playing: true,
        selectedClipId: clipId,
        crossfade: layer === "B" ? 1 : 0,
        activeLayer: layer,
        layers: {
          ...state.layers,
          [layer]: createLayerState(layer, clipId),
        },
      }),
      clip,
    ),
    "info",
    `Loaded ${clipId} into Layer ${layer}.`,
  );
}

function takeNextClip(state: PlayerState): PlayerState {
  return advanceClip(
    state,
    1,
    "Advanced",
    false,
    null,
    true,
    state.visual.settings.shuffle,
  );
}

function takeFreshNextClip(state: PlayerState): PlayerState {
  return advanceClip(
    state,
    1,
    "Advanced",
    false,
    null,
    true,
    state.visual.settings.shuffle,
  );
}

function takePreviousClip(state: PlayerState): PlayerState {
  return advanceClip(state, -1, "Returned", false);
}

function advanceClip(
  state: PlayerState,
  direction: 1 | -1,
  verb: "Advanced" | "Returned",
  respectProviderFilters = true,
  trackContext: SchedulerTrackContext | null = null,
  avoidRecent = false,
  shuffle = false,
  respectTrackLocks = false,
  allowPreloadedFallback = false,
  preferContext = false,
): PlayerState {
  const activeClipId = state.layers[state.activeLayer].clipId;
  const playableClips = availablePlayableClips(state, respectProviderFilters);

  if (playableClips.length === 0) {
    return appendLog(state, "warn", "No playable clips available.");
  }

  const anchorClipId = playlistAnchorClipId(state, activeClipId);
  const anchorIndex = playableClips.findIndex(
    (clip) => clip.id === anchorClipId,
  );
  const activeIndex = playableClips.findIndex(
    (clip) => clip.id === activeClipId,
  );
  const baseIndex = anchorIndex >= 0 ? anchorIndex : Math.max(0, activeIndex);
  const nextIndex = wrapIndex(baseIndex + direction, playableClips.length);
  const playbackClipIds = playbackHistoryClipIds(state);
  const playbackAssetIds = playbackHistoryAssetIds(state);
  const recentClipIds = new Set(avoidRecent ? playbackClipIds : []);
  const contextRecentClipIds = new Set(trackContext ? playbackClipIds : []);
  const contextExcludedClipIds =
    trackContext && (avoidRecent || respectTrackLocks)
      ? trackContextLockedClipIds(
          playableClips,
          trackContext,
          contextRecentClipIds,
        )
      : new Set<string>();
  const excludedClipIds = new Set([
    ...layerClipIds(state),
    ...recentClipIds,
    ...contextExcludedClipIds,
  ]);
  const excludedAssetIds = assetIdsForClips(playableClips, excludedClipIds);
  for (const assetId of avoidRecent ? playbackAssetIds : []) {
    excludedAssetIds.add(assetId);
  }
  const fallbackClip = playableClips[nextIndex];
  const layerExcludedClipIds = new Set([
    ...layerClipIds(state),
    ...contextExcludedClipIds,
  ]);
  const layerExcludedAssetIds = assetIdsForClips(
    playableClips,
    layerExcludedClipIds,
  );
  const activeExcludedClipIds = new Set([
    ...(activeClipId ? [activeClipId] : []),
    ...recentClipIds,
    ...contextExcludedClipIds,
  ]);
  const activeExcludedAssetIds = assetIdsForClips(
    playableClips,
    activeExcludedClipIds,
  );
  for (const assetId of avoidRecent ? playbackAssetIds : []) {
    activeExcludedAssetIds.add(assetId);
  }
  const contextSelectionClipIds = new Set([
    ...layerClipIds(state),
    ...contextRecentClipIds,
    ...contextExcludedClipIds,
  ]);
  const contextSelectionAssetIds = assetIdsForClips(
    playableClips,
    contextSelectionClipIds,
  );
  for (const assetId of trackContext ? playbackAssetIds : []) {
    contextSelectionAssetIds.add(assetId);
  }
  const currentTrackContextKey = trackContextKey(trackContext);
  const hasPendingTrackContext = Boolean(
    trackContext &&
    currentTrackContextKey &&
    state.visual.pendingTrackContextKey === currentTrackContextKey,
  );
  const contextClip =
    trackContext && (hasPendingTrackContext || preferContext) && direction === 1
      ? selectContextClip(playableClips, activeClipId, trackContext, {
          excludedAssetIds: contextSelectionAssetIds,
          excludedClipIds: contextSelectionClipIds,
        })
      : null;
  const preferredContextClip =
    hasPendingTrackContext || preferContext ? contextClip : null;
  const fallbackExcludedClipIds = allowPreloadedFallback
    ? activeExcludedClipIds
    : layerExcludedClipIds;
  const fallbackExcludedAssetIds = allowPreloadedFallback
    ? activeExcludedAssetIds
    : layerExcludedAssetIds;
  const shouldScanForAlternative = avoidRecent || allowPreloadedFallback;
  const fallbackClipCandidate =
    shouldScanForAlternative &&
    isClipExcluded(
      fallbackClip,
      fallbackExcludedClipIds,
      fallbackExcludedAssetIds,
    )
      ? null
      : fallbackClip;
  const shuffledClip =
    !preferredContextClip && shuffle && direction === 1
      ? selectShuffleClip(playableClips, {
          activeClipId,
          context: null,
          excludedAssetIds,
          excludedClipIds,
        })
      : null;
  const leastRecentShuffledClip =
    !preferredContextClip && shuffle && direction === 1
      ? selectLeastRecentClip(playableClips, {
          excludedAssetIds: layerExcludedAssetIds,
          excludedClipIds: layerExcludedClipIds,
          recentAssetIds: playbackAssetIds,
          recentClipIds: playbackClipIds,
        })
      : null;
  const nextClip =
    preferredContextClip ??
    shuffledClip ??
    leastRecentShuffledClip ??
    (!shuffle && allowPreloadedFallback ? fallbackClipCandidate : null) ??
    (shouldScanForAlternative
      ? adjacentUnexcludedClip(
          playableClips,
          fallbackClip,
          direction,
          excludedClipIds,
          excludedAssetIds,
        )
      : null) ??
    (shouldScanForAlternative
      ? adjacentUnexcludedClip(
          playableClips,
          fallbackClip,
          direction,
          layerExcludedClipIds,
          layerExcludedAssetIds,
        )
      : null) ??
    (shuffle || !allowPreloadedFallback ? fallbackClipCandidate : null);

  if (!nextClip) {
    return appendLog(state, "warn", "No fresh playable clips available.");
  }

  const nextAnchorClipId = nextPlaylistAnchorClipId({
    anchorClipId,
    contextClip,
    fallbackClip,
    nextClip,
    shuffle,
    trackContext,
  });
  const nextLayer: LayerKey = state.activeLayer === "A" ? "B" : "A";

  return appendLog(
    recordPlaybackHistory(
      armManualScheduler(
        {
          ...state,
          playing: true,
          selectedClipId: nextClip.id,
          crossfade: nextLayer === "B" ? 1 : 0,
          activeLayer: nextLayer,
          visual: {
            ...state.visual,
            playlistAnchorClipId: nextAnchorClipId,
            pendingTrackContextKey: hasPendingTrackContext
              ? null
              : (state.visual.pendingTrackContextKey ?? null),
          },
          layers: {
            ...state.layers,
            [nextLayer]: createLayerState(nextLayer, nextClip.id),
          },
          hardening: {
            ...state.hardening,
            session: {
              ...state.hardening.session,
              clipsPlayed: state.hardening.session.clipsPlayed + 1,
            },
          },
        },
        { playlistAnchorClipId: nextAnchorClipId },
      ),
      nextClip,
    ),
    "info",
    `${verb} to ${nextClip.title} on Layer ${nextLayer}.`,
  );
}

function playlistAnchorClipId(
  state: PlayerState,
  activeClipId: string | null,
): string | null {
  return state.visual.playlistAnchorClipId ?? activeClipId ?? null;
}

function nextPlaylistAnchorClipId({
  anchorClipId,
  contextClip,
  fallbackClip,
  nextClip,
  shuffle,
  trackContext,
}: {
  anchorClipId: string | null;
  contextClip: MediaClip | null;
  fallbackClip: MediaClip;
  nextClip: MediaClip;
  shuffle: boolean;
  trackContext: SchedulerTrackContext | null;
}): string {
  const isTrackOverlay = Boolean(
    trackContext &&
    !shuffle &&
    contextClip &&
    nextClip.id === contextClip.id &&
    nextClip.id !== fallbackClip.id,
  );

  return isTrackOverlay ? (anchorClipId ?? nextClip.id) : nextClip.id;
}

function layerClipIds(state: PlayerState): Set<string> {
  return new Set(
    Object.values(state.layers)
      .map((layer) => layer.clipId)
      .filter((clipId): clipId is string => Boolean(clipId)),
  );
}

function assetIdsForClips(
  clips: MediaClip[],
  clipIds: Set<string>,
): Set<string> {
  return new Set(
    clips
      .filter((clip) => clipIds.has(clip.id))
      .map((clip) => clip.assetId)
      .filter((assetId): assetId is string => Boolean(assetId)),
  );
}

function wrapIndex(index: number, length: number): number {
  return ((index % length) + length) % length;
}

function adjacentUnexcludedClip(
  clips: MediaClip[],
  fallbackClip: MediaClip,
  direction: 1 | -1,
  excludedClipIds: Set<string>,
  excludedAssetIds: Set<string>,
): MediaClip | null {
  const startIndex = clips.findIndex((clip) => clip.id === fallbackClip.id);

  for (let offset = 0; offset < clips.length; offset += 1) {
    const clip =
      clips[wrapIndex(startIndex + offset * direction, clips.length)];

    if (
      !excludedClipIds.has(clip.id) &&
      !(clip.assetId && excludedAssetIds.has(clip.assetId))
    ) {
      return clip;
    }
  }

  return null;
}

function applyCrossfade(state: PlayerState, value: number): PlayerState {
  const crossfade = clampNumber(value, 0, 1);
  const activeLayer = crossfade >= 0.5 ? "B" : "A";
  const activeClipId = state.layers[activeLayer].clipId;

  return {
    ...state,
    crossfade,
    activeLayer,
    selectedClipId: activeClipId ?? state.selectedClipId,
  };
}

function applyBlackout(state: PlayerState, enabled: boolean): PlayerState {
  return appendLog(
    {
      ...state,
      controls: { ...state.controls, blackout: enabled },
    },
    "info",
    enabled ? "Blackout enabled." : "Blackout disabled.",
  );
}

function applyStyle(state: PlayerState, style: VisualStyle): PlayerState {
  return appendLog(
    {
      ...state,
      controls: { ...state.controls, style },
    },
    "info",
    `Visual style set to ${style}.`,
  );
}

function applyEnergy(state: PlayerState, value: number): PlayerState {
  const energy = clampNumber(value, 0, 1);
  const settings = sanitizeSchedulerSettings({
    ...state.visual.settings,
    effectIntensity: energy,
  });

  return appendLog(
    {
      ...state,
      visual: { ...state.visual, settings },
      controls: { ...state.controls, energy },
    },
    "info",
    `Remote energy set to ${Math.round(energy * 100)}.`,
  );
}

function applySensitivity(state: PlayerState, value: number): PlayerState {
  const sensitivity = clampNumber(value, 0, 1);
  const settings = sanitizeSchedulerSettings({
    ...state.visual.settings,
    sensitivity,
  });

  return appendLog(
    {
      ...state,
      visual: { ...state.visual, settings },
      controls: { ...state.controls, sensitivity },
    },
    "info",
    `Remote sensitivity set to ${Math.round(sensitivity * 100)}.`,
  );
}

function applyTrackContext(
  state: PlayerState,
  context: SchedulerTrackContext | null,
): PlayerState {
  const currentKey = trackContextKey(state.controls.trackContext);
  const nextKey = trackContextKey(context);
  const changed = Boolean(context && currentKey !== nextKey);
  const visual = !context
    ? {
        ...state.visual,
        pendingTrackContextKey: null,
      }
    : changed
      ? {
          ...state.visual,
          pendingTrackContextKey: nextKey,
          nextSwitchBeat: nextSwitchBeat(
            state.visual.frame.beatIndex,
            Math.min(state.visual.settings.intervalBeats, 16),
          ),
          message: "Track context changed; scheduler rearmed.",
        }
      : {
          ...state.visual,
          pendingTrackContextKey: state.visual.pendingTrackContextKey ?? null,
        };

  return appendLog(
    {
      ...state,
      visual,
      controls: { ...state.controls, trackContext: context },
    },
    "info",
    context
      ? `Scheduler track context set to ${context.title}.`
      : "Scheduler track context cleared.",
  );
}

function trackContextKey(
  context: SchedulerTrackContext | null | undefined,
): string {
  return context?.trackId ?? context?.id ?? context?.title ?? "";
}

function banCurrentClip(state: PlayerState): PlayerState {
  const activeClipId = state.layers[state.activeLayer].clipId;

  if (!activeClipId) {
    return appendLog(state, "warn", "No active clip to ban.");
  }

  const updatedState = {
    ...state,
    controls: {
      ...state.controls,
      bannedClipIds: Array.from(
        new Set([...state.controls.bannedClipIds, activeClipId]),
      ),
    },
  };
  const nextState = takeNextClip(updatedState);

  return appendLog(nextState, "warn", `Banned current clip ${activeClipId}.`);
}

function applySchedulerSettings(
  state: PlayerState,
  settings: Partial<SchedulerSettings>,
): PlayerState {
  const nextSettings = sanitizeSchedulerSettings({
    ...state.visual.settings,
    ...settings,
  });

  return appendLog(
    {
      ...state,
      visual: {
        ...state.visual,
        settings: nextSettings,
        nextSwitchBeat: nextSwitchBeat(
          state.visual.frame.beatIndex,
          nextSettings.intervalBeats,
        ),
        message: nextSettings.enabled
          ? "Beat scheduler armed."
          : "Beat scheduler disabled.",
      },
      controls: {
        ...state.controls,
        energy: nextSettings.effectIntensity,
        sensitivity: nextSettings.sensitivity,
      },
    },
    "info",
    nextSettings.enabled
      ? "Beat scheduler settings updated."
      : "Beat scheduler disabled.",
  );
}

function updateVisualFrame(
  state: PlayerState,
  command: Extract<PlayerCommand, { type: "scheduler-frame" }>,
): PlayerState {
  const currentBeat = Math.max(0, Math.floor(command.frame.beatIndex));
  const lastSwitchBeat =
    state.visual.lastSwitchBeat !== null &&
    state.visual.lastSwitchBeat > currentBeat
      ? null
      : state.visual.lastSwitchBeat;

  return {
    ...state,
    visual: {
      ...state.visual,
      frame: command.frame,
      layerPlaybackRates: normalizePlaybackRates(command.playbackRates),
      crossfadeMs: clampNumber(command.crossfadeMs, 360, 8000),
      lastSwitchBeat,
      nextSwitchBeat: command.nextSwitchBeat,
      status: command.frame.mode,
      message: command.message,
    },
  };
}

function applySchedulerSwitch(
  state: PlayerState,
  command: Extract<PlayerCommand, { type: "scheduler-switch" }>,
): PlayerState {
  if (state.visual.lastSwitchBeat === command.beatIndex) {
    return appendLog(
      state,
      "info",
      `Ignored duplicate scheduler switch on beat ${command.beatIndex}.`,
    );
  }

  const switched = advanceClip(
    state,
    1,
    "Advanced",
    false,
    state.controls.trackContext,
    true,
    state.visual.settings.shuffle,
    Boolean(state.controls.trackContext),
    true,
    Boolean(state.controls.trackContext),
  );

  if (switched.logs[0]?.message === "No fresh playable clips available.") {
    return switched;
  }

  return appendLog(
    {
      ...switched,
      visual: {
        ...switched.visual,
        frame: command.frame,
        layerPlaybackRates: normalizePlaybackRates(command.playbackRates),
        crossfadeMs: clampNumber(command.crossfadeMs, 360, 8000),
        lastSwitchBeat: command.beatIndex,
        nextSwitchBeat: command.nextSwitchBeat,
        switchCount: switched.visual.switchCount + 1,
        status: command.frame.mode,
        message: command.reason,
      },
      hardening: {
        ...switched.hardening,
        session: {
          ...switched.hardening.session,
          schedulerSwitches: switched.hardening.session.schedulerSwitches + 1,
        },
      },
    },
    "info",
    `Scheduler switched on beat ${command.beatIndex}.`,
  );
}

function hasClip(state: PlayerState, clipId: string): boolean {
  return state.playlist.some((clip) => clip.id === clipId);
}

function ensurePlaybackHistoryState(state: PlayerState): PlayerState {
  return state.playbackHistory
    ? state
    : recordPlaybackHistory(
        state,
        state.playlist.find(
          (clip) => clip.id === state.layers[state.activeLayer].clipId,
        ) ?? null,
      );
}
