export type AutopilotPlanInput = {
  maxDurationSeconds: number;
  minDurationSeconds: number;
  runtimeMinutes: number;
};

export type AutopilotPlan = {
  bufferCount: number;
  estimatedClipSeconds: number;
  maxDownloads: number;
  targetCount: number;
};

const DEFAULT_LIVE_SLOT_SECONDS = 45;
const MAX_DOWNLOADS = 200;
const MAX_TARGET_CLIPS = 160;

export function computeAutopilotPlan(input: AutopilotPlanInput): AutopilotPlan {
  const runtimeSeconds = clampNumber(input.runtimeMinutes, 10, 480) * 60;
  const minDurationSeconds = clampNumber(input.minDurationSeconds, 3, 900);
  const maxDurationSeconds = Math.max(
    minDurationSeconds,
    clampNumber(input.maxDurationSeconds, 3, 1800),
  );
  const estimatedClipSeconds = clampNumber(
    DEFAULT_LIVE_SLOT_SECONDS,
    minDurationSeconds,
    maxDurationSeconds,
  );
  const targetCount = clampInt(
    Math.ceil(runtimeSeconds / estimatedClipSeconds),
    1,
    MAX_TARGET_CLIPS,
  );
  const maxDownloads = clampInt(
    Math.ceil(targetCount * 1.25),
    targetCount,
    MAX_DOWNLOADS,
  );

  return {
    bufferCount: Math.max(0, maxDownloads - targetCount),
    estimatedClipSeconds,
    maxDownloads,
    targetCount,
  };
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.max(min, Math.min(max, value));
}
