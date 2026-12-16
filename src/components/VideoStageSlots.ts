import { unloadMediaElements } from "../lib/mediaElementLifecycle";

export const videoSlotIndexes = [0, 1] as const;
export type VideoSlotIndex = (typeof videoSlotIndexes)[number];

export function videoPreloadMode(
  slot: VideoSlotIndex,
  activeSlot: VideoSlotIndex,
  visible: boolean,
): "auto" | "metadata" | "none" {
  if (slot === activeSlot) {
    return visible ? "auto" : "metadata";
  }

  return visible ? "metadata" : "none";
}

export function videoSlotClassName(
  slot: VideoSlotIndex,
  activeSlot: VideoSlotIndex,
  blendSlot: VideoSlotIndex | null,
): string {
  return [
    "video-layer-slot",
    slot === activeSlot ? "active" : "",
    slot === blendSlot ? "incoming active" : "",
    blendSlot !== null && slot === activeSlot ? "outgoing" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function pauseVideoSlots(videos: Array<HTMLVideoElement | null>): void {
  for (const video of videos) {
    video?.pause();
  }
}

export function resetVideoSlots(videos: Array<HTMLVideoElement | null>): void {
  for (const video of videos) {
    if (!video) {
      continue;
    }

    video.pause();
    setVideoTime(video, 0);
  }
}

export function unloadVideoSlots(ref: {
  current: Array<HTMLVideoElement | null>;
}): void {
  unloadMediaElements(ref.current);
  ref.current = [null, null];
}

export function setVideoTime(video: HTMLVideoElement, seconds: number): void {
  try {
    video.currentTime = seconds;
  } catch {
    // Some browsers reject seeks before metadata is ready. Playback can recover.
  }
}

export function clearBlendTimer(timerRef: { current: number | null }): void {
  if (timerRef.current !== null) {
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }
}

export function clearLoopMonitor(timerRef: { current: number | null }): void {
  if (timerRef.current !== null) {
    window.clearInterval(timerRef.current);
    timerRef.current = null;
  }
}
