import { isSafeClipId } from "./remoteCommandUtils";

export function libraryClipForRemoteId({
  clipId,
  libraryClips,
  playbackClip,
}: {
  clipId: string;
  libraryClips: unknown;
  playbackClip?: unknown;
}): Record<string, unknown> | null {
  if (playbackClip && typeof playbackClip === "object") {
    return playbackClip as Record<string, unknown>;
  }

  if (!Array.isArray(libraryClips)) {
    return null;
  }

  return (
    libraryClips.find(
      (clip): clip is Record<string, unknown> =>
        Boolean(clip) &&
        typeof clip === "object" &&
        (clip as Record<string, unknown>).id === clipId,
    ) ?? null
  );
}

export function safeClipIdFromRecord(
  record: Record<string, unknown>,
): string | null {
  return isSafeClipId(record.id) ? record.id : null;
}
