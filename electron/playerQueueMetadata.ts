import type { MediaClip, PlayerState } from "./playerState";

export function mergeQueuedClipMetadata(
  state: PlayerState,
  clipId: string,
  candidate: MediaClip,
): PlayerState {
  return {
    ...state,
    playlist: state.playlist.map((clip) =>
      clip.id === clipId ? mergeClipMetadata(clip, candidate) : clip,
    ),
  };
}

function mergeClipMetadata(
  current: MediaClip,
  candidate: MediaClip,
): MediaClip {
  return {
    ...current,
    bpm: current.bpm ?? candidate.bpm,
    contextText: mergedContextText(current.contextText, candidate.contextText),
    trackIds: mergedTrackIds(current.trackIds, candidate.trackIds),
  };
}

function mergedTrackIds(
  current: string[] | undefined,
  next: string[] | undefined,
): string[] | undefined {
  const merged = [...(current ?? []), ...(next ?? [])].filter(Boolean);
  return merged.length ? [...new Set(merged)] : undefined;
}

function mergedContextText(
  current: string | undefined,
  next: string | undefined,
): string | undefined {
  if (!current) return next;
  if (!next || current.includes(next)) return current;
  return `${current} ${next}`.replace(/\s+/gu, " ").trim().slice(0, 1000);
}
