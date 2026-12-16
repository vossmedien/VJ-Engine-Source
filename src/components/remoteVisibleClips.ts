import type { MediaClip } from "../lib/player";

export function isRemoteVisibleClip(clip: MediaClip): boolean {
  return clip.source === "provider";
}

export function remoteVisibleClips(clips: MediaClip[]): MediaClip[] {
  return clips.filter(isRemoteVisibleClip);
}
