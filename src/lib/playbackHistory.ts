export type PlaybackHistoryClip = {
  assetId?: string;
  id: string;
};

export type PlaybackHistoryState = {
  recentAssetIds: string[];
  recentClipIds: string[];
};

const maxHistoryItems = 300;

export function createPlaybackHistory(
  clip: PlaybackHistoryClip | null = null,
): PlaybackHistoryState {
  return clip
    ? {
        recentAssetIds: clip.assetId ? [clip.assetId] : [],
        recentClipIds: [clip.id],
      }
    : { recentAssetIds: [], recentClipIds: [] };
}

export function recordPlaybackHistory<TState extends PlaybackHistoryCarrier>(
  state: TState,
  clip: PlaybackHistoryClip | null | undefined,
): TState {
  if (!clip) {
    return withPlaybackHistory(state, normalizedPlaybackHistory(state));
  }

  return withPlaybackHistory(state, {
    recentAssetIds: clip.assetId
      ? prependUnique(
          clip.assetId,
          normalizedPlaybackHistory(state).recentAssetIds,
        )
      : normalizedPlaybackHistory(state).recentAssetIds,
    recentClipIds: prependUnique(
      clip.id,
      normalizedPlaybackHistory(state).recentClipIds,
    ),
  });
}

export function prunePlaybackHistory<TState extends PlaybackHistoryCarrier>(
  state: TState,
  clips: PlaybackHistoryClip[],
): TState {
  const clipIds = new Set(clips.map((clip) => clip.id));
  const assetIds = new Set(
    clips
      .map((clip) => clip.assetId)
      .filter((assetId): assetId is string => Boolean(assetId)),
  );
  const history = normalizedPlaybackHistory(state);

  return withPlaybackHistory(state, {
    recentAssetIds: history.recentAssetIds.filter((assetId) =>
      assetIds.has(assetId),
    ),
    recentClipIds: history.recentClipIds.filter((clipId) =>
      clipIds.has(clipId),
    ),
  });
}

export function playbackHistoryAssetIds(
  state: PlaybackHistoryCarrier,
): string[] {
  return normalizedPlaybackHistory(state).recentAssetIds;
}

export function playbackHistoryClipIds(
  state: PlaybackHistoryCarrier,
): string[] {
  return normalizedPlaybackHistory(state).recentClipIds;
}

function normalizedPlaybackHistory(
  state: PlaybackHistoryCarrier,
): PlaybackHistoryState {
  return {
    recentAssetIds: uniqueStrings(state.playbackHistory?.recentAssetIds ?? []),
    recentClipIds: uniqueStrings(state.playbackHistory?.recentClipIds ?? []),
  };
}

function withPlaybackHistory<TState extends PlaybackHistoryCarrier>(
  state: TState,
  playbackHistory: PlaybackHistoryState,
): TState {
  return {
    ...state,
    playbackHistory: {
      recentAssetIds: playbackHistory.recentAssetIds.slice(0, maxHistoryItems),
      recentClipIds: playbackHistory.recentClipIds.slice(0, maxHistoryItems),
    },
  };
}

function prependUnique(value: string, values: string[]): string[] {
  return uniqueStrings([value, ...values]).slice(0, maxHistoryItems);
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

type PlaybackHistoryCarrier = {
  playbackHistory?: PlaybackHistoryState;
};
