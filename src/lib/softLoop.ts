const MIN_SOFT_LOOP_WINDOW_SECONDS = 0.32;
const MAX_SOFT_LOOP_WINDOW_SECONDS = 0.56;

export function softLoopWindowSeconds(durationSeconds: number): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return MIN_SOFT_LOOP_WINDOW_SECONDS;
  }

  return Math.min(
    MAX_SOFT_LOOP_WINDOW_SECONDS,
    Math.max(MIN_SOFT_LOOP_WINDOW_SECONDS, durationSeconds * 0.07),
  );
}

export function shouldStartSoftLoop({
  currentTimeSeconds,
  durationSeconds,
}: {
  currentTimeSeconds: number;
  durationSeconds: number;
}): boolean {
  if (
    !Number.isFinite(currentTimeSeconds) ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0
  ) {
    return false;
  }

  return (
    currentTimeSeconds >=
    durationSeconds - softLoopWindowSeconds(durationSeconds)
  );
}
