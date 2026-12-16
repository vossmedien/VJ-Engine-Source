import type { MediaClip, PlayerState } from "./player";

export function liveCockpitTracks(playerState: PlayerState): {
  now: MediaClip | null;
  next: MediaClip | null;
} {
  const activeClipId =
    playerState.layers[playerState.activeLayer].clipId ??
    playerState.selectedClipId;
  const activeIndex = playerState.playlist.findIndex(
    (clip) => clip.id === activeClipId,
  );
  const cueLayer = playerState.activeLayer === "A" ? "B" : "A";
  const cueClipId = playerState.layers[cueLayer].clipId;

  return {
    now: activeIndex >= 0 ? playerState.playlist[activeIndex] : null,
    next:
      cueClipId && cueClipId !== activeClipId
        ? (playerState.playlist.find((clip) => clip.id === cueClipId) ?? null)
        : null,
  };
}
