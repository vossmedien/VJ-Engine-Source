import {
  reducePlayerState,
  type MediaClip,
  type PlayerState,
} from "./playerState";

export function queueEventSetClipsNext(
  state: PlayerState,
  clips: MediaClip[],
): PlayerState {
  let nextState = state;
  const queuedClipIds: string[] = [];

  for (const clip of uniqueAssets(clips)) {
    nextState = reducePlayerState(nextState, { type: "enqueue-clip", clip });
    const queued = findQueuedClip(nextState.playlist, clip);
    if (queued) queuedClipIds.push(queued.id);
  }

  const activeClipId = activeQueueClipId(nextState);
  const movableIds = queuedClipIds.filter((clipId) => clipId !== activeClipId);
  const blockIds = new Set(movableIds);
  const playlistWithoutBlock = nextState.playlist.filter(
    (clip) => !blockIds.has(clip.id),
  );
  const anchorIndex = activeClipId
    ? playlistWithoutBlock.findIndex((clip) => clip.id === activeClipId)
    : -1;
  const beforeClipId =
    anchorIndex >= 0
      ? (playlistWithoutBlock[anchorIndex + 1]?.id ?? null)
      : null;

  for (const clipId of movableIds) {
    nextState = reducePlayerState(nextState, {
      type: "reorder-playlist",
      beforeClipId,
      clipId,
    });
  }

  return nextState;
}

function activeQueueClipId(state: PlayerState): string | null {
  const playableIds = new Set(
    state.playlist
      .filter((clip) => clip.source !== "diagnostic")
      .map((clip) => clip.id),
  );
  const activeId = state.layers[state.activeLayer].clipId;
  if (activeId && playableIds.has(activeId)) return activeId;
  if (state.selectedClipId && playableIds.has(state.selectedClipId)) {
    return state.selectedClipId;
  }
  return state.playlist.find((clip) => playableIds.has(clip.id))?.id ?? null;
}

function findQueuedClip(
  playlist: MediaClip[],
  candidate: MediaClip,
): MediaClip | null {
  return (
    playlist.find(
      (clip) =>
        clip.id === candidate.id ||
        Boolean(candidate.assetId && clip.assetId === candidate.assetId),
    ) ?? null
  );
}

function uniqueAssets(clips: MediaClip[]): MediaClip[] {
  const seen = new Set<string>();
  return clips.filter((clip) => {
    const key = clip.assetId ?? clip.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
