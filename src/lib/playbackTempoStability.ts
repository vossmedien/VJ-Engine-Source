export type PlaybackTempoStabilityState = {
  appliedBpm: number | null;
  candidateBpm: number | null;
  candidateSinceMs: number;
  contextKey: string;
  unavailableSinceMs: number | null;
};

type PlaybackTempoStabilityInput = {
  atMs: number;
  bpm: number | null;
  contextKey: string;
};

const TEMPO_STABILITY_MS = 2_000;
const TEMPO_RELEASE_MS = 1_500;
const TEMPO_CHANGE_RATIO = 0.03;
const TEMPO_SMOOTHING_WEIGHT = 0.2;

export function createPlaybackTempoStabilityState(): PlaybackTempoStabilityState {
  return {
    appliedBpm: null,
    candidateBpm: null,
    candidateSinceMs: 0,
    contextKey: "",
    unavailableSinceMs: null,
  };
}

export function updatePlaybackTempoStability(
  current: PlaybackTempoStabilityState,
  input: PlaybackTempoStabilityInput,
): PlaybackTempoStabilityState {
  const atMs = sanitizedMs(input.atMs);
  const bpm = sanitizedBpm(input.bpm);

  if (input.contextKey !== current.contextKey) {
    return {
      appliedBpm: null,
      candidateBpm: bpm,
      candidateSinceMs: atMs,
      contextKey: input.contextKey,
      unavailableSinceMs: bpm === null ? atMs : null,
    };
  }

  if (bpm === null) {
    const unavailableSinceMs = current.unavailableSinceMs ?? atMs;

    if (atMs - unavailableSinceMs < TEMPO_RELEASE_MS) {
      return { ...current, unavailableSinceMs };
    }

    return {
      ...current,
      appliedBpm: null,
      candidateBpm: null,
      candidateSinceMs: atMs,
      unavailableSinceMs,
    };
  }

  if (
    current.candidateBpm === null ||
    hasMaterialTempoChange(current.candidateBpm, bpm)
  ) {
    return {
      ...current,
      candidateBpm: bpm,
      candidateSinceMs: atMs,
      unavailableSinceMs: null,
    };
  }

  const candidateBpm =
    current.candidateBpm * (1 - TEMPO_SMOOTHING_WEIGHT) +
    bpm * TEMPO_SMOOTHING_WEIGHT;
  const stableLongEnough =
    atMs - current.candidateSinceMs >= TEMPO_STABILITY_MS;
  const appliedBpm =
    stableLongEnough &&
    (current.appliedBpm === null ||
      hasMaterialTempoChange(current.appliedBpm, candidateBpm))
      ? candidateBpm
      : current.appliedBpm;

  return {
    ...current,
    appliedBpm,
    candidateBpm,
    unavailableSinceMs: null,
  };
}

export function hasMaterialTempoChange(
  previousBpm: number | null,
  nextBpm: number | null,
): boolean {
  if (previousBpm === null || nextBpm === null) {
    return previousBpm !== nextBpm;
  }

  if (previousBpm <= 0 || nextBpm <= 0) {
    return previousBpm !== nextBpm;
  }

  return Math.abs(nextBpm - previousBpm) / previousBpm >= TEMPO_CHANGE_RATIO;
}

function sanitizedBpm(value: number | null): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function sanitizedMs(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}
