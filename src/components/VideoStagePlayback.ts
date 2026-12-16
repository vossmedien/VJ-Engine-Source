import type { MediaClip } from "../lib/player";

const PLAYBACK_RATE_EPSILON = 0.015;
const PLAYBACK_RETRY_DELAY_MS = 180;

export function playVideo(
  video: HTMLVideoElement,
  playing: boolean,
  reportLayerError: (message: string) => void,
): void {
  video.muted = true;
  void video.play().catch((error: unknown) => {
    const name = error instanceof DOMException ? error.name : "";

    if (name === "AbortError") {
      return;
    }

    window.setTimeout(() => {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && playing) {
        void video.play().catch(() => {
          reportLayerError("Browser blocked or failed video playback.");
        });
        return;
      }

      reportLayerError("Browser blocked or failed video playback.");
    }, PLAYBACK_RETRY_DELAY_MS);
  });
}

export function syncVideoPlaybackRate(
  video: HTMLVideoElement,
  playbackRate: number,
): void {
  if (Math.abs(video.playbackRate - playbackRate) >= PLAYBACK_RATE_EPSILON) {
    video.playbackRate = playbackRate;
  }
}

export function clipPlaybackTiming(
  clip: MediaClip,
  intrinsicDurationSeconds: number,
): {
  durationSeconds: number;
  endSeconds: number;
  startSeconds: number;
} {
  const intrinsicDuration =
    Number.isFinite(intrinsicDurationSeconds) && intrinsicDurationSeconds > 0
      ? intrinsicDurationSeconds
      : (clip.assetDurationSeconds ?? clip.durationSeconds);
  const startSeconds = clipPlaybackStartSeconds(clip);
  const configuredEnd = Number.isFinite(clip.segmentEndSeconds)
    ? Number(clip.segmentEndSeconds)
    : startSeconds + clip.durationSeconds;
  const endSeconds = Math.min(
    intrinsicDuration,
    Math.max(startSeconds + 0.25, configuredEnd),
  );

  return {
    durationSeconds: Math.max(0.25, endSeconds - startSeconds),
    endSeconds,
    startSeconds,
  };
}

export function clipPlaybackStartSeconds(clip: MediaClip | null): number {
  const startSeconds = Number(clip?.segmentStartSeconds ?? 0);

  return Number.isFinite(startSeconds) && startSeconds > 0 ? startSeconds : 0;
}
