import { formatMessage, type Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import { remoteVisibleClips } from "./remoteVisibleClips";

export function buildRemoteQueue(
  playlist: MediaClip[],
  activeClipId: string | null,
): MediaClip[] {
  const playable = remoteVisibleClips(playlist);
  const activeIndex = playable.findIndex((clip) => clip.id === activeClipId);

  if (activeIndex < 0) {
    return playable.slice(0, 12);
  }

  return [
    ...playable.slice(activeIndex),
    ...playable.slice(0, activeIndex),
  ].slice(0, 12);
}

export function findClipById(
  primary: MediaClip[],
  fallback: MediaClip[],
  clipId: string,
): MediaClip | null {
  return (
    primary.find((clip) => clip.id === clipId) ??
    fallback.find((clip) => clip.id === clipId) ??
    null
  );
}

export function libraryClipToastMessage(
  messages: Messages,
  clips: MediaClip[],
): string {
  return clips.length === 1
    ? formatMessage(messages.library.newClipToastDetail, {
        title: clips[0]?.title ?? "",
      })
    : formatMessage(messages.library.newClipToastDetailPlural, {
        count: clips.length,
      });
}
