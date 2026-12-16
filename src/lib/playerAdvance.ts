import {
  playbackHistoryAssetIds,
  playbackHistoryClipIds,
  recordPlaybackHistory,
} from "./playbackHistory";
import { armManualScheduler } from "./playerQueue";
import { appendLog } from "./playerLog";
import {
  adjacentUnexcludedClip,
  assetIdsForClips,
  layerClipIds,
  selectLeastRecentClip,
  selectShuffleClip,
  wrapIndex,
} from "./playerClipSelection";
import { selectContextClip } from "./playerContext";
import { createLayerState, inactiveLayer } from "./playerLayer";
import {
  availablePlayableClips,
  isClipExcluded,
  trackContextLockedClipIds,
} from "./playerPlayableClips";
import { trackContextKey } from "./playerTrackContext";
import type {
  MediaClip,
  PlayerState,
  SchedulerTrackContext,
} from "./playerTypes";

type AdjacentClipOptions = {
  avoidRecent?: boolean;
  allowPreloadedFallback?: boolean;
  preferContext?: boolean;
  respectProviderFilters?: boolean;
  respectTrackLocks?: boolean;
  shuffle?: boolean;
  trackContext?: SchedulerTrackContext | null;
};

export function takeNextClip(state: PlayerState): PlayerState {
  const nextState = buildAdjacentClipState(state, 1, {
    avoidRecent: true,
    allowPreloadedFallback: true,
    respectProviderFilters: false,
    shuffle: state.visual.settings.shuffle,
  });

  if (!nextState) {
    return appendLog(state, "warn", "No playable clips available.");
  }

  const clip = state.playlist.find(
    (item) => item.id === nextState.selectedClipId,
  );

  return appendLog(
    nextState,
    "info",
    `Advanced to ${clip?.title ?? "next clip"} on Layer ${nextState.activeLayer}.`,
  );
}

export function takeFreshNextClip(state: PlayerState): PlayerState {
  const nextState = buildAdjacentClipState(state, 1, {
    avoidRecent: true,
    respectProviderFilters: false,
    shuffle: state.visual.settings.shuffle,
  });

  if (!nextState) {
    return appendLog(state, "warn", "No playable clips available.");
  }

  const clip = state.playlist.find(
    (item) => item.id === nextState.selectedClipId,
  );

  return appendLog(
    nextState,
    "info",
    `Advanced to ${clip?.title ?? "next clip"} on Layer ${nextState.activeLayer}.`,
  );
}

export function takePreviousClip(state: PlayerState): PlayerState {
  const nextState = buildAdjacentClipState(state, -1, {
    respectProviderFilters: false,
  });

  if (!nextState) {
    return appendLog(state, "warn", "No playable clips available.");
  }

  const clip = state.playlist.find(
    (item) => item.id === nextState.selectedClipId,
  );

  return appendLog(
    nextState,
    "info",
    `Returned to ${clip?.title ?? "previous clip"} on Layer ${nextState.activeLayer}.`,
  );
}

export function buildAdjacentClipState(
  state: PlayerState,
  direction: 1 | -1,
  options: AdjacentClipOptions = {},
): PlayerState | null {
  const activeClipId = state.layers[state.activeLayer].clipId;
  const currentIndex = Math.max(
    0,
    state.playlist.findIndex((clip) => clip.id === activeClipId),
  );
  const playableClips = availablePlayableClips(
    state,
    options.respectProviderFilters ?? true,
  );

  if (playableClips.length === 0) {
    return null;
  }

  const anchorClipId = playlistAnchorClipId(state, activeClipId);
  const anchorPlayableIndex = playableClips.findIndex(
    (clip) => clip.id === anchorClipId,
  );
  const activePlayableIndex = playableClips.findIndex(
    (clip) => clip.id === activeClipId,
  );
  const fallbackIndex = currentIndex % playableClips.length;
  const playbackClipIds = playbackHistoryClipIds(state);
  const playbackAssetIds = playbackHistoryAssetIds(state);
  const recentClipIds = new Set(options.avoidRecent ? playbackClipIds : []);
  const contextRecentClipIds = new Set(
    options.trackContext ? playbackClipIds : [],
  );
  const contextExcludedClipIds =
    options.trackContext && (options.avoidRecent || options.respectTrackLocks)
      ? trackContextLockedClipIds(
          playableClips,
          options.trackContext,
          contextRecentClipIds,
        )
      : new Set<string>();
  const excludedClipIds = new Set([
    ...layerClipIds(state),
    ...recentClipIds,
    ...contextExcludedClipIds,
  ]);
  const excludedAssetIds = assetIdsForClips(playableClips, excludedClipIds);

  for (const assetId of options.avoidRecent ? playbackAssetIds : []) {
    excludedAssetIds.add(assetId);
  }

  const fallbackClip = fallbackPlaylistClip({
    activePlayableIndex,
    anchorPlayableIndex,
    currentIndex: fallbackIndex,
    direction,
    playableClips,
  });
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
  const preloadedExcludedClipIds = new Set([
    ...(activeClipId ? [activeClipId] : []),
    ...contextExcludedClipIds,
  ]);
  const preloadedExcludedAssetIds = assetIdsForClips(
    playableClips,
    preloadedExcludedClipIds,
  );
  const preloadedFallbackClip =
    options.allowPreloadedFallback &&
    fallbackClip.id !== activeClipId &&
    layerClipIds(state).has(fallbackClip.id) &&
    !isClipExcluded(
      fallbackClip,
      preloadedExcludedClipIds,
      preloadedExcludedAssetIds,
    )
      ? fallbackClip
      : null;

  for (const assetId of options.avoidRecent ? playbackAssetIds : []) {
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

  for (const assetId of options.trackContext ? playbackAssetIds : []) {
    contextSelectionAssetIds.add(assetId);
  }

  const currentTrackContextKey = trackContextKey(options.trackContext);
  const hasPendingTrackContext = Boolean(
    options.trackContext &&
    currentTrackContextKey &&
    state.visual.pendingTrackContextKey === currentTrackContextKey,
  );
  const contextClip =
    options.trackContext &&
    (hasPendingTrackContext || options.preferContext) &&
    direction === 1
      ? selectContextClip(playableClips, activeClipId, options.trackContext, {
          excludedAssetIds: contextSelectionAssetIds,
          excludedClipIds: contextSelectionClipIds,
        })
      : null;
  const preferredContextClip =
    hasPendingTrackContext || options.preferContext ? contextClip : null;
  const fallbackExcludedClipIds = options.allowPreloadedFallback
    ? activeExcludedClipIds
    : layerExcludedClipIds;
  const fallbackExcludedAssetIds = options.allowPreloadedFallback
    ? activeExcludedAssetIds
    : layerExcludedAssetIds;
  const shouldScanForAlternative =
    Boolean(options.avoidRecent) || Boolean(options.allowPreloadedFallback);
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
    !preferredContextClip && options.shuffle && direction === 1
      ? selectShuffleClip(playableClips, {
          activeClipId,
          context: null,
          excludedAssetIds,
          excludedClipIds,
        })
      : null;
  const leastRecentShuffledClip =
    !preferredContextClip && options.shuffle && direction === 1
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
    preloadedFallbackClip ??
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
    (options.shuffle || !options.allowPreloadedFallback
      ? fallbackClipCandidate
      : null);

  if (!nextClip) {
    return null;
  }

  return buildNextClipState({
    contextClip,
    fallbackClip,
    hasPendingTrackContext,
    nextClip,
    options,
    playlistAnchorClipId: anchorClipId,
    state,
  });
}

function fallbackPlaylistClip({
  activePlayableIndex,
  anchorPlayableIndex,
  currentIndex,
  direction,
  playableClips,
}: {
  activePlayableIndex: number;
  anchorPlayableIndex: number;
  currentIndex: number;
  direction: 1 | -1;
  playableClips: MediaClip[];
}): MediaClip {
  const index =
    anchorPlayableIndex >= 0
      ? wrapIndex(anchorPlayableIndex + direction, playableClips.length)
      : activePlayableIndex >= 0
        ? wrapIndex(activePlayableIndex + direction, playableClips.length)
        : currentIndex;

  return playableClips[index];
}

function buildNextClipState({
  contextClip,
  fallbackClip,
  hasPendingTrackContext,
  nextClip,
  options,
  playlistAnchorClipId,
  state,
}: {
  contextClip: MediaClip | null;
  fallbackClip: MediaClip;
  hasPendingTrackContext: boolean;
  nextClip: MediaClip;
  options: AdjacentClipOptions;
  playlistAnchorClipId: string | null;
  state: PlayerState;
}): PlayerState {
  const nextAnchorClipId = nextPlaylistAnchorClipId({
    anchorClipId: playlistAnchorClipId,
    contextClip,
    fallbackClip,
    nextClip,
    shuffle: Boolean(options.shuffle),
    trackContext: options.trackContext ?? null,
  });
  const nextLayer = inactiveLayer(state.activeLayer);
  const nextCrossfade = nextLayer === "B" ? 1 : 0;

  return recordPlaybackHistory(
    armManualScheduler(
      {
        ...state,
        playing: true,
        selectedClipId: nextClip.id,
        crossfade: nextCrossfade,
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
