import type { PlayerState } from "./playerState";

export function placeQueuedBlockAfterActive(
  state: PlayerState,
  queuedIds: string[],
): PlayerState {
  const blockIds = new Set(queuedIds);
  const block = state.playlist.filter((clip) => blockIds.has(clip.id));
  const playlist = state.playlist.filter((clip) => !blockIds.has(clip.id));
  const anchorId = activeQueueClipId(
    state,
    playlist
      .filter((clip) => clip.source !== "diagnostic")
      .map((clip) => clip.id),
  );
  const insertIndex = anchorId
    ? playlist.findIndex((clip) => clip.id === anchorId) + 1
    : playlist.length;

  return {
    ...state,
    playlist: [
      ...playlist.slice(0, Math.max(0, insertIndex)),
      ...block,
      ...playlist.slice(Math.max(0, insertIndex)),
    ],
  };
}

export function nextQueueTarget(
  state: PlayerState,
  clipId: string,
): { beforeClipId: string | null } | null {
  const clipIds = state.playlist
    .filter((clip) => clip.source !== "diagnostic")
    .map((clip) => clip.id);
  if (!clipIds.includes(clipId)) return null;

  const activeClipId = activeQueueClipId(state, clipIds);
  if (!activeClipId || activeClipId === clipId) return null;
  const withoutClip = clipIds.filter((id) => id !== clipId);
  const activeIndex = withoutClip.indexOf(activeClipId);

  return {
    beforeClipId:
      activeIndex >= 0 ? (withoutClip[activeIndex + 1] ?? null) : null,
  };
}

function activeQueueClipId(
  state: PlayerState,
  clipIds: string[],
): string | null {
  const activeLayerClipId = state.layers[state.activeLayer].clipId;
  if (activeLayerClipId && clipIds.includes(activeLayerClipId)) {
    return activeLayerClipId;
  }
  return state.selectedClipId && clipIds.includes(state.selectedClipId)
    ? state.selectedClipId
    : (clipIds[0] ?? null);
}
