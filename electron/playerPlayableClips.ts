import type {
  MediaClip,
  PlayerState,
  SchedulerTrackContext,
} from "./playerTypes";

export function availablePlayableClips(
  state: PlayerState,
  respectProviderFilters: boolean,
): MediaClip[] {
  const bannedClipIds = new Set(state.controls.bannedClipIds);
  const available = state.playlist.filter(
    (clip) =>
      clip.source !== "diagnostic" &&
      !bannedClipIds.has(clip.id) &&
      (!respectProviderFilters || providerEnabledForClip(state, clip)),
  );

  if (available.length > 0) {
    return available;
  }

  return state.playlist.filter((clip) => clip.source !== "diagnostic");
}

export function trackContextLockedClipIds(
  clips: MediaClip[],
  trackContext: SchedulerTrackContext,
  recentClipIds: Set<string>,
): Set<string> {
  const currentTrackIds = new Set(
    [trackContext.trackId, trackContext.id].filter(
      (trackId): trackId is string => Boolean(trackId),
    ),
  );

  if (!currentTrackIds.size) {
    return new Set();
  }

  return new Set(
    clips
      .filter(
        (clip) =>
          isTrackExclusiveClip(clip) &&
          clip.trackIds?.length &&
          (!clip.trackIds.some((trackId) => currentTrackIds.has(trackId)) ||
            recentClipIds.has(clip.id)),
      )
      .map((clip) => clip.id),
  );
}

function isTrackExclusiveClip(clip: MediaClip): boolean {
  return clip.providerId === "ai-google" || Boolean(clip.trackLinks?.length);
}

export function isClipExcluded(
  clip: MediaClip,
  excludedClipIds: Set<string>,
  excludedAssetIds: Set<string>,
): boolean {
  return (
    excludedClipIds.has(clip.id) ||
    Boolean(clip.assetId && excludedAssetIds.has(clip.assetId))
  );
}

function providerEnabledForClip(state: PlayerState, clip: MediaClip): boolean {
  if (!clip.providerId) {
    return true;
  }

  return (
    state.controls.providers.find((provider) => provider.id === clip.providerId)
      ?.enabled ?? true
  );
}
