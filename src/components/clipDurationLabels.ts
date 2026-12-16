import { formatMessage, type Messages } from "../i18n";
import type { MediaClip } from "../lib/player";

const LONG_ASSET_SEGMENT_THRESHOLD_SECONDS = 90;
const FALLBACK_LIVE_SLOT_SECONDS = 45;

export function formatClipDuration(durationSeconds?: number): string {
  if (!durationSeconds) {
    return "?s";
  }

  const seconds = Math.round(durationSeconds);

  if (seconds < 60) {
    return `${seconds}s`;
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;

  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
}

export function liveSlotDurationLabel(
  clip: MediaClip,
  messages: Messages,
): string {
  return `${messages.queue.liveSegment} ${formatClipDuration(
    clip.durationSeconds,
  )}`;
}

export function originalDurationLabel(
  durationSeconds: number | undefined,
  messages: Messages,
): string {
  return `${messages.queue.originalDuration} ${formatClipDuration(
    durationSeconds,
  )}`;
}

export function originalDurationSuffix(
  clip: MediaClip,
  messages: Messages,
): string {
  return shouldShowOriginalDuration(clip)
    ? ` · ${originalDurationLabel(clip.assetDurationSeconds, messages)}`
    : "";
}

export function libraryLiveSlotLabel(
  clip: MediaClip,
  messages: Messages,
): string {
  if (clip.segmentId) {
    return formatClipDuration(clip.durationSeconds);
  }

  if ((clip.durationSeconds ?? 0) > LONG_ASSET_SEGMENT_THRESHOLD_SECONDS) {
    return formatMessage(messages.library.liveSlotMax, {
      duration: formatClipDuration(FALLBACK_LIVE_SLOT_SECONDS),
    });
  }

  return messages.library.liveSlotFull;
}

export function shouldShowOriginalDuration(clip: MediaClip): boolean {
  return Boolean(
    clip.segmentId &&
    clip.assetDurationSeconds &&
    Math.abs(clip.assetDurationSeconds - clip.durationSeconds) > 1,
  );
}
