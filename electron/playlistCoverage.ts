import type { MediaClip } from "./playerState";

export type PlaylistCoverageOptions = {
  maxClipLoops?: number;
  slotSeconds?: number;
};

export const DEFAULT_AUTOPILOT_SLOT_SECONDS = 45;

export function playlistPlaybackCoverageSeconds(
  clips: MediaClip[],
  options: PlaylistCoverageOptions = {},
): number {
  return clips.reduce(
    (total, clip) => total + clipPlaybackCoverageSeconds(clip, options),
    0,
  );
}

export function clipPlaybackCoverageSeconds(
  clip: MediaClip,
  options: PlaylistCoverageOptions = {},
): number {
  const duration = positiveNumber(clip.durationSeconds);

  if (!duration) {
    return 0;
  }

  return Math.min(
    positiveNumber(options.slotSeconds) ?? DEFAULT_AUTOPILOT_SLOT_SECONDS,
    duration * sanitizedMaxClipLoops(options.maxClipLoops),
  );
}

export function coverageDurationTargetReached(
  playlistDurationSeconds: number,
  targetDurationSeconds: number,
): boolean {
  const targetDuration = positiveNumber(targetDurationSeconds);

  if (!targetDuration) {
    return true;
  }

  const playlistDuration = positiveNumber(playlistDurationSeconds) ?? 0;

  return playlistDuration >= targetDuration;
}

export function playlistCoverageTargetReached({
  playlistCount,
  playlistDurationSeconds,
  targetCount,
  targetDurationSeconds,
}: {
  playlistCount: number;
  playlistDurationSeconds: number;
  targetCount?: number;
  targetDurationSeconds?: number;
}): boolean {
  const targetDuration = positiveNumber(targetDurationSeconds);

  if (targetDuration) {
    return coverageDurationTargetReached(
      playlistDurationSeconds,
      targetDuration,
    );
  }

  const countTarget = positiveNumber(targetCount);

  return countTarget === null || playlistCount >= countTarget;
}

function sanitizedMaxClipLoops(value: number | undefined): number {
  const loops = Number(value);

  return Number.isFinite(loops) && loops > 0 ? Math.floor(loops) : 3;
}

function positiveNumber(value: number | undefined): number | null {
  const number = Number(value);

  return Number.isFinite(number) && number > 0 ? number : null;
}
