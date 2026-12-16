import type { MediaClip, PlayerState } from "./playerState";
import { reducePlayerState } from "./playerState";
import { findDuplicatePlaylistClip } from "./playlistDedupe";
import { queueNextTarget } from "./remoteCommandUtils";

export function queueClipNext(
  state: PlayerState,
  clip: MediaClip,
): PlayerState {
  const queuedClip = findDuplicatePlaylistClip(state.playlist, clip);
  const targetClipId = queuedClip?.id ?? clip.id;
  const queuedState = queuedClip
    ? state
    : reducePlayerState(state, { type: "enqueue-clip", clip });
  const target = queueNextTarget(queuedState, targetClipId);

  if (!target) {
    return queuedState;
  }

  return reducePlayerState(queuedState, {
    type: "reorder-playlist",
    clipId: targetClipId,
    beforeClipId: target.beforeClipId,
  });
}
