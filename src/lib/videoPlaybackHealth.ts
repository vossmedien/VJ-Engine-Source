export type VideoPlaybackRecoveryAction = "none" | "resume" | "reload";

export type VideoPlaybackHealthState = {
  clipId: string;
  lastProgressAtMs: number;
  lastRecoveryAtMs: number;
  lastTimeSeconds: number;
  recoveryCount: number;
};

type VideoPlaybackHealthInput = {
  atMs: number;
  clipId: string;
  currentTimeSeconds: number;
  paused: boolean;
  playing: boolean;
  readyState: number;
  seeking: boolean;
  visible: boolean;
};

type VideoPlaybackHealthResult = {
  action: VideoPlaybackRecoveryAction;
  state: VideoPlaybackHealthState;
};

const MIN_READY_STATE = 2;
const MIN_PROGRESS_SECONDS = 0.045;
const LOOP_BACKWARD_EPSILON_SECONDS = 0.45;
const PAUSED_RECOVERY_MS = 240;
const STALL_RECOVERY_MS = 1200;
const HARD_STALL_RECOVERY_MS = 3600;
const RECOVERY_COOLDOWN_MS = 800;
const RELOAD_AFTER_RECOVERY_COUNT = 2;

export function createVideoPlaybackHealthState(
  clipId: string,
  atMs = 0,
  currentTimeSeconds = 0,
): VideoPlaybackHealthState {
  return {
    clipId,
    lastProgressAtMs: sanitizedMs(atMs),
    lastRecoveryAtMs: 0,
    lastTimeSeconds: sanitizedSeconds(currentTimeSeconds),
    recoveryCount: 0,
  };
}

export function updateVideoPlaybackHealth(
  previous: VideoPlaybackHealthState,
  input: VideoPlaybackHealthInput,
): VideoPlaybackHealthResult {
  const atMs = sanitizedMs(input.atMs);
  const currentTimeSeconds = sanitizedSeconds(input.currentTimeSeconds);
  const baseState =
    previous.clipId === input.clipId
      ? previous
      : createVideoPlaybackHealthState(input.clipId, atMs, currentTimeSeconds);

  if (
    !input.playing ||
    !input.visible ||
    input.seeking ||
    input.readyState < MIN_READY_STATE
  ) {
    return {
      action: "none",
      state: {
        ...baseState,
        lastProgressAtMs: atMs,
        lastTimeSeconds: currentTimeSeconds,
      },
    };
  }

  if (hasPlaybackProgress(baseState.lastTimeSeconds, currentTimeSeconds)) {
    return {
      action: "none",
      state: {
        ...baseState,
        lastProgressAtMs: atMs,
        lastTimeSeconds: currentTimeSeconds,
      },
    };
  }

  const stalledForMs = Math.max(0, atMs - baseState.lastProgressAtMs);
  const recoveryCooldownMs = Math.max(0, atMs - baseState.lastRecoveryAtMs);
  const canRecover = recoveryCooldownMs >= RECOVERY_COOLDOWN_MS;
  const pausedTooLong = input.paused && stalledForMs >= PAUSED_RECOVERY_MS;
  const stalledTooLong = !input.paused && stalledForMs >= STALL_RECOVERY_MS;

  if (!canRecover || (!pausedTooLong && !stalledTooLong)) {
    return {
      action: "none",
      state: {
        ...baseState,
        lastTimeSeconds: currentTimeSeconds,
      },
    };
  }

  const shouldReload =
    stalledForMs >= HARD_STALL_RECOVERY_MS &&
    baseState.recoveryCount >= RELOAD_AFTER_RECOVERY_COUNT;

  return {
    action: shouldReload ? "reload" : "resume",
    state: {
      ...baseState,
      lastRecoveryAtMs: atMs,
      lastTimeSeconds: currentTimeSeconds,
      recoveryCount: baseState.recoveryCount + 1,
    },
  };
}

function hasPlaybackProgress(previousSeconds: number, nextSeconds: number) {
  return (
    nextSeconds >= previousSeconds + MIN_PROGRESS_SECONDS ||
    nextSeconds + LOOP_BACKWARD_EPSILON_SECONDS < previousSeconds
  );
}

function sanitizedMs(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function sanitizedSeconds(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}
