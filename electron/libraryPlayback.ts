import type { MediaClip } from "./playerState";

export function findPlaybackClipForAsset({
  assetId,
  fallbackClip,
  libraryClips,
  playlist,
}: {
  assetId: string;
  fallbackClip?: MediaClip | null;
  libraryClips: MediaClip[];
  playlist: MediaClip[];
}): MediaClip | null {
  const playlistClip = findAssetClip(playlist, assetId);
  const libraryClip = findAssetClip(libraryClips, assetId);
  const enrichedClip = libraryClip ?? fallbackClip ?? null;

  if (playlistClip && enrichedClip) {
    return mergePlaybackClip(playlistClip, enrichedClip);
  }

  return playlistClip ?? enrichedClip;
}

function findAssetClip(
  clips: MediaClip[],
  assetId: string,
): MediaClip | undefined {
  return clips.find((clip) => clip.id === assetId || clip.assetId === assetId);
}

function mergePlaybackClip(
  playlistClip: MediaClip,
  enrichedClip: MediaClip,
): MediaClip {
  return {
    ...playlistClip,
    bpm: playlistClip.bpm ?? enrichedClip.bpm,
    contextText: mergedContextText(
      playlistClip.contextText,
      enrichedClip.contextText,
    ),
    trackIds: mergedTrackIds(playlistClip.trackIds, enrichedClip.trackIds),
  };
}

function mergedContextText(
  current: string | undefined,
  next: string | undefined,
): string | undefined {
  if (!current) {
    return next;
  }

  if (!next || current.includes(next)) {
    return current;
  }

  return `${current} ${next}`.slice(0, 500);
}

function mergedTrackIds(
  current: string[] | undefined,
  next: string[] | undefined,
): string[] | undefined {
  const merged = [...(current ?? []), ...(next ?? [])].filter(Boolean);

  return merged.length ? [...new Set(merged)] : undefined;
}
