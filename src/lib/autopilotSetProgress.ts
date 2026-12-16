import type { MediaClip } from "./player";
import {
  playlistCoverageTargetReached,
  playlistPlaybackCoverageSeconds,
} from "./playlistCoverage";

export type AutopilotSetProgressInput = {
  libraryClips: MediaClip[];
  maxClipLoops?: number;
  playlistClips: MediaClip[];
  targetCount: number;
  targetDurationMinutes?: number;
};

export type AutopilotSetProgress = {
  libraryDurationSeconds: number;
  libraryProgress: number;
  libraryReadyCount: number;
  missingCount: number;
  missingDurationSeconds: number;
  playlistDurationSeconds: number;
  playlistProgress: number;
  playlistQueuedCount: number;
  targetCount: number;
  targetDurationSeconds: number;
  waitingCount: number;
};

export function computeAutopilotSetProgress({
  libraryClips,
  maxClipLoops,
  playlistClips,
  targetCount,
  targetDurationMinutes,
}: AutopilotSetProgressInput): AutopilotSetProgress {
  const target = Math.max(0, Math.round(targetCount));
  const libraryIds = new Set(
    libraryClips.filter(isSetClip).map((clip) => clip.id),
  );
  const playlistIds = new Set(
    playlistClips.filter(isSetClip).map((clip) => clip.id),
  );
  const waitingCount = [...libraryIds].filter(
    (id) => !playlistIds.has(id),
  ).length;
  const targetDurationSeconds = targetDuration(targetDurationMinutes);
  const coverageOptions = { maxClipLoops };
  const libraryDurationSeconds = clipDurationSeconds(
    libraryClips,
    coverageOptions,
  );
  const playlistDurationSeconds = clipDurationSeconds(
    playlistClips,
    coverageOptions,
  );
  const missingDurationSeconds = Math.max(
    0,
    targetDurationSeconds - playlistDurationSeconds,
  );
  const hasDurationTarget = targetDurationSeconds > 0;
  const targetReached = playlistCoverageTargetReached({
    playlistCount: playlistIds.size,
    playlistDurationSeconds,
    targetCount: target,
    targetDurationSeconds,
  });

  return {
    libraryDurationSeconds,
    libraryProgress: hasDurationTarget
      ? progressValue(libraryDurationSeconds, targetDurationSeconds)
      : progressValue(libraryIds.size, target),
    libraryReadyCount: libraryIds.size,
    missingCount: targetReached ? 0 : Math.max(0, target - playlistIds.size),
    missingDurationSeconds,
    playlistDurationSeconds,
    playlistProgress: hasDurationTarget
      ? progressValue(playlistDurationSeconds, targetDurationSeconds)
      : progressValue(playlistIds.size, target),
    playlistQueuedCount: playlistIds.size,
    targetCount: target,
    targetDurationSeconds,
    waitingCount,
  };
}

function isSetClip(clip: MediaClip): boolean {
  return clip.source === "provider";
}

function progressValue(value: number, target: number): number {
  if (target <= 0) {
    return 0;
  }

  return Math.max(0, Math.min(1, value / target));
}

function clipDurationSeconds(
  clips: MediaClip[],
  options: { maxClipLoops?: number },
): number {
  return playlistPlaybackCoverageSeconds(clips.filter(isSetClip), options);
}

function targetDuration(minutes: number | undefined): number {
  const duration = Number(minutes);

  return Number.isFinite(duration) && duration > 0 ? duration * 60 : 0;
}
