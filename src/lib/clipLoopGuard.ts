export type ClipLoopGuardState = {
  clipId: string;
  lastTimeSeconds: number;
  loopCount: number;
  triggered: boolean;
};

type ClipLoopGuardInput = {
  clipId: string;
  currentTimeSeconds: number;
  durationSeconds: number;
  enabled: boolean;
  maxLoops: number;
};

type ClipLoopGuardResult = {
  shouldAdvance: boolean;
  state: ClipLoopGuardState;
};

const LOOP_BACKWARD_EPSILON_SECONDS = 0.45;
const MIN_GUARD_WINDOW_SECONDS = 0.25;
const MAX_GUARD_WINDOW_SECONDS = 1;

export function createClipLoopGuardState(clipId: string): ClipLoopGuardState {
  return {
    clipId,
    lastTimeSeconds: 0,
    loopCount: 0,
    triggered: false,
  };
}

export function updateClipLoopGuard(
  previous: ClipLoopGuardState,
  input: ClipLoopGuardInput,
): ClipLoopGuardResult {
  const baseState =
    previous.clipId === input.clipId
      ? previous
      : createClipLoopGuardState(input.clipId);
  const currentTimeSeconds = sanitizedSeconds(input.currentTimeSeconds);
  const durationSeconds = sanitizedSeconds(input.durationSeconds);
  const maxLoops = Math.max(1, Math.floor(input.maxLoops));
  const looped =
    currentTimeSeconds + LOOP_BACKWARD_EPSILON_SECONDS <
    baseState.lastTimeSeconds;
  const loopCount = baseState.loopCount + (looped ? 1 : 0);
  const guardWindowSeconds = loopGuardWindowSeconds(durationSeconds);
  const nearEnd =
    durationSeconds > 0 &&
    currentTimeSeconds >= durationSeconds - guardWindowSeconds;
  const reachingLoopLimit = loopCount + 1 >= maxLoops && nearEnd;
  const exceededLoopLimit = looped && loopCount >= maxLoops;
  const shouldAdvance =
    input.enabled &&
    !baseState.triggered &&
    (reachingLoopLimit || exceededLoopLimit);

  return {
    shouldAdvance,
    state: {
      clipId: input.clipId,
      lastTimeSeconds: currentTimeSeconds,
      loopCount,
      triggered: baseState.triggered || shouldAdvance,
    },
  };
}

function loopGuardWindowSeconds(durationSeconds: number): number {
  if (durationSeconds <= 0) {
    return MIN_GUARD_WINDOW_SECONDS;
  }

  return Math.min(
    MAX_GUARD_WINDOW_SECONDS,
    Math.max(MIN_GUARD_WINDOW_SECONDS, durationSeconds * 0.08),
  );
}

function sanitizedSeconds(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}
