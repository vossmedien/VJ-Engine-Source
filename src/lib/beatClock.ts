export type BeatClockMode = "idle" | "live" | "system" | "simulator";

export type BeatClockSourceStatus =
  | "idle"
  | "starting"
  | "running"
  | "permission-denied"
  | "unsupported"
  | "error";

export type FrequencyBands = {
  low: number;
  mid: number;
  high: number;
};

export type BeatClockConfig = {
  minBpm: number;
  maxBpm: number;
  onsetThreshold: number;
  minOnsetIntervalMs: number;
  maxOnsets: number;
};

export type BeatClockState = {
  mode: BeatClockMode;
  status: BeatClockSourceStatus;
  bpm: number | null;
  confidence: number;
  phase: number;
  beatIndex: number;
  lastBeatAtMs: number | null;
  locked: boolean;
  lockBpm: number | null;
  tapBpm: number | null;
  visualOffsetMs: number;
  energy: number;
  bands: FrequencyBands;
  onset: boolean;
  message: string;
};

export type BeatAnalysisFrame = {
  atMs: number;
  energy: number;
  bands?: Partial<FrequencyBands>;
};

export const SYSTEM_AUDIO_NO_SIGNAL_MESSAGE =
  "System audio capture has no signal.";

export const DEFAULT_BEAT_CLOCK_CONFIG: BeatClockConfig = {
  minBpm: 45,
  maxBpm: 200,
  onsetThreshold: 1.5,
  minOnsetIntervalMs: 220,
  maxOnsets: 24,
};

const TAP_WINDOW = 8;
const RECENT_ONSET_BEATS = 4;
const SIGNAL_CONFIDENCE_FLOOR = 0.64;
const SIGNAL_DECAY_CONFIDENCE = 0.985;
const MISSING_SIGNAL_CONFIDENCE_THRESHOLD = 0.05;
const MISSING_SIGNAL_ENERGY_THRESHOLD = 0.01;
const MISSING_SIGNAL_BAND_THRESHOLD = 0.02;
const SYSTEM_AUDIO_SIGNAL_GRACE_BEATS = 4;
const SYSTEM_AUDIO_SIGNAL_GRACE_MIN_MS = 1500;
const SYSTEM_AUDIO_SIGNAL_GRACE_MAX_MS = 4000;

export function createInitialBeatClockState(
  overrides: Partial<BeatClockState> = {},
): BeatClockState {
  return {
    mode: "idle",
    status: "idle",
    bpm: null,
    confidence: 0,
    phase: 0,
    beatIndex: 0,
    lastBeatAtMs: null,
    locked: false,
    lockBpm: null,
    tapBpm: null,
    visualOffsetMs: 0,
    energy: 0,
    bands: {
      low: 0,
      mid: 0,
      high: 0,
    },
    onset: false,
    message: "Audio engine idle.",
    ...overrides,
  };
}

export class BeatEstimator {
  private readonly config: BeatClockConfig;
  private readonly onsetTimes: number[] = [];
  private smoothedEnergy = 0.015;
  private lastOnsetAtMs: number | null = null;
  private beatIndex = 0;
  private beatIndexAtLastOnset = 0;

  constructor(config: BeatClockConfig = DEFAULT_BEAT_CLOCK_CONFIG) {
    this.config = config;
  }

  reset(): void {
    this.onsetTimes.length = 0;
    this.smoothedEnergy = 0.015;
    this.lastOnsetAtMs = null;
    this.beatIndex = 0;
    this.beatIndexAtLastOnset = 0;
  }

  update(
    previousState: BeatClockState,
    frame: BeatAnalysisFrame,
  ): BeatClockState {
    const energy = clamp01(frame.energy);
    const baseline = Math.max(0.01, this.smoothedEnergy);
    const onset =
      energy > baseline * this.config.onsetThreshold &&
      (this.lastOnsetAtMs === null ||
        frame.atMs - this.lastOnsetAtMs >= this.config.minOnsetIntervalMs);

    this.smoothedEnergy = this.smoothedEnergy * 0.92 + energy * 0.08;

    if (onset) {
      const elapsedBeats = elapsedKnownTempoBeats(
        this.lastOnsetAtMs,
        frame.atMs,
        previousState.locked ? previousState.lockBpm : previousState.bpm,
      );

      this.beatIndex = this.beatIndexAtLastOnset + elapsedBeats;
      this.beatIndexAtLastOnset = this.beatIndex;
      this.lastOnsetAtMs = frame.atMs;
      this.onsetTimes.push(frame.atMs);

      if (this.onsetTimes.length > this.config.maxOnsets) {
        this.onsetTimes.shift();
      }
    }

    const estimated = estimateBpmFromOnsets(this.onsetTimes, this.config);
    const simulatorBpm =
      previousState.mode === "simulator" ? (previousState.bpm ?? 124) : null;
    const bpm = previousState.locked
      ? previousState.lockBpm
      : (simulatorBpm ??
        estimated.bpm ??
        previousState.tapBpm ??
        previousState.bpm);
    const recentSignalConfidence = computeSignalConfidenceFloor(
      previousState,
      frame.atMs,
      bpm,
      energy,
      frame.bands,
      this.lastOnsetAtMs,
      onset,
    );
    const retainedConfidence =
      bpm &&
      (hasAudioSignal(energy, frame.bands, onset) ||
        isInsideSystemAudioSignalGrace(bpm, this.lastOnsetAtMs, frame.atMs))
        ? previousState.confidence * SIGNAL_DECAY_CONFIDENCE
        : 0;
    const phase = computeBeatPhase(
      frame.atMs + previousState.visualOffsetMs,
      bpm,
      this.lastOnsetAtMs,
    );
    const beatIndex = projectedBeatIndex({
      anchorAtMs: this.lastOnsetAtMs,
      anchorBeatIndex: this.beatIndexAtLastOnset,
      atMs: frame.atMs,
      bpm,
      currentBeatIndex: this.beatIndex,
    });

    this.beatIndex = beatIndex;

    return {
      ...previousState,
      bpm,
      confidence: previousState.locked
        ? 1
        : roundConfidence(
            Math.max(
              previousState.mode === "simulator" ? 1 : 0,
              estimated.confidence,
              previousState.tapBpm ? 0.82 : 0,
              recentSignalConfidence,
              retainedConfidence,
            ),
          ),
      phase,
      beatIndex,
      lastBeatAtMs: this.lastOnsetAtMs,
      energy,
      bands: {
        low: clamp01(frame.bands?.low ?? previousState.bands.low),
        mid: clamp01(frame.bands?.mid ?? previousState.bands.mid),
        high: clamp01(frame.bands?.high ?? previousState.bands.high),
      },
      onset,
      message: onset ? "Beat onset detected." : previousState.message,
    };
  }
}

function elapsedKnownTempoBeats(
  anchorAtMs: number | null,
  atMs: number,
  bpm: number | null,
): number {
  if (anchorAtMs === null || !bpm) {
    return 1;
  }

  return Math.max(1, Math.round((atMs - anchorAtMs) / (60000 / bpm)));
}

function projectedBeatIndex({
  anchorAtMs,
  anchorBeatIndex,
  atMs,
  bpm,
  currentBeatIndex,
}: {
  anchorAtMs: number | null;
  anchorBeatIndex: number;
  atMs: number;
  bpm: number | null;
  currentBeatIndex: number;
}): number {
  if (anchorAtMs === null || !bpm) {
    return currentBeatIndex;
  }

  const elapsedBeats = Math.floor((atMs - anchorAtMs) / (60000 / bpm));

  return Math.max(currentBeatIndex, anchorBeatIndex + elapsedBeats);
}

export function normalizeBpm(
  bpm: number,
  config: BeatClockConfig = DEFAULT_BEAT_CLOCK_CONFIG,
): number | null {
  if (!Number.isFinite(bpm) || bpm <= 0) {
    return null;
  }

  let normalized = bpm;

  while (normalized < config.minBpm) {
    normalized *= 2;
  }

  while (normalized > config.maxBpm) {
    normalized /= 2;
  }

  if (normalized < config.minBpm || normalized > config.maxBpm) {
    return null;
  }

  return roundBpm(normalized);
}

export function estimateBpmFromOnsets(
  onsetTimesMs: number[],
  config: BeatClockConfig = DEFAULT_BEAT_CLOCK_CONFIG,
): { bpm: number | null; confidence: number } {
  if (onsetTimesMs.length < 4) {
    return { bpm: null, confidence: 0 };
  }

  const intervals = onsetTimesMs
    .slice(1)
    .map((time, index) => time - onsetTimesMs[index])
    .filter((interval) => interval >= 180 && interval <= 2000);

  if (intervals.length < 3) {
    return { bpm: null, confidence: 0 };
  }

  const medianInterval = median(intervals);
  const rawBpm = 60000 / medianInterval;
  const bpm = normalizeBpm(rawBpm, config);

  if (!bpm) {
    return { bpm: null, confidence: 0 };
  }

  const mean =
    intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
  const variance =
    intervals.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
    intervals.length;
  const coefficientOfVariation = Math.sqrt(variance) / mean;
  const stability = clamp01(1 - coefficientOfVariation * 4);
  const sampleStrength = clamp01(intervals.length / 10);

  return {
    bpm,
    confidence: roundConfidence(stability * sampleStrength),
  };
}

export function tapTempo(
  tapTimesMs: number[],
  config: BeatClockConfig = DEFAULT_BEAT_CLOCK_CONFIG,
): { taps: number[]; bpm: number | null; confidence: number } {
  const taps = tapTimesMs.slice(-TAP_WINDOW);

  if (taps.length < 2) {
    return { taps, bpm: null, confidence: 0 };
  }

  const intervals = taps
    .slice(1)
    .map((time, index) => time - taps[index])
    .filter((interval) => interval >= 250 && interval <= 1500);

  if (intervals.length === 0) {
    return { taps: [taps[taps.length - 1]], bpm: null, confidence: 0 };
  }

  const bpm = normalizeBpm(60000 / median(intervals), config);
  const confidence = bpm ? clamp01(0.55 + intervals.length * 0.08) : 0;

  return {
    taps,
    bpm,
    confidence: roundConfidence(confidence),
  };
}

export function applyBpmLock(
  state: BeatClockState,
  bpm: number | null,
): BeatClockState {
  const normalized = bpm
    ? normalizeBpm(bpm, DEFAULT_BEAT_CLOCK_CONFIG)
    : state.bpm;

  if (!normalized) {
    return {
      ...state,
      locked: false,
      lockBpm: null,
      message: "Cannot lock BPM without a valid tempo.",
    };
  }

  return {
    ...state,
    bpm: normalized,
    locked: true,
    lockBpm: normalized,
    confidence: 1,
    message: `BPM locked at ${normalized}.`,
  };
}

export function releaseBpmLock(state: BeatClockState): BeatClockState {
  return {
    ...state,
    locked: false,
    lockBpm: null,
    message: "BPM lock released.",
  };
}

export function setVisualOffset(
  state: BeatClockState,
  offsetMs: number,
): BeatClockState {
  const visualOffsetMs = Math.round(
    Math.min(500, Math.max(-500, Number.isFinite(offsetMs) ? offsetMs : 0)),
  );

  return {
    ...state,
    visualOffsetMs,
    message: `Visual offset set to ${visualOffsetMs}ms.`,
  };
}

export function hasMissingSystemAudioSignal(
  state: BeatClockState | null | undefined,
  atMs?: number,
): boolean {
  if (!state || state.mode !== "system" || state.status !== "running") {
    return false;
  }

  const hasConfidence = state.confidence > MISSING_SIGNAL_CONFIDENCE_THRESHOLD;
  const hasSignal = hasUsableBeatSignal(state);
  const hasRecentBeat = isInsideSystemAudioSignalGrace(
    state.bpm,
    state.lastBeatAtMs,
    atMs,
  );

  return !hasConfidence && !hasSignal && !hasRecentBeat;
}

export function normalizeBeatClockSignalState(
  state: BeatClockState,
  atMs?: number,
): BeatClockState {
  if (hasMissingSystemAudioSignal(state, atMs)) {
    return {
      ...state,
      bpm: state.locked ? state.bpm : null,
      lastBeatAtMs: state.locked ? state.lastBeatAtMs : null,
      onset: false,
      phase: state.locked ? state.phase : 0,
      message: SYSTEM_AUDIO_NO_SIGNAL_MESSAGE,
    };
  }

  if (
    state.mode === "system" &&
    state.status === "running" &&
    state.message === SYSTEM_AUDIO_NO_SIGNAL_MESSAGE
  ) {
    return {
      ...state,
      message: "System audio capture running.",
    };
  }

  return state;
}

function isInsideSystemAudioSignalGrace(
  bpm: number | null,
  lastBeatAtMs: number | null,
  atMs: number | undefined,
): boolean {
  if (!bpm || lastBeatAtMs === null || !Number.isFinite(atMs)) {
    return false;
  }

  const graceMs = Math.min(
    SYSTEM_AUDIO_SIGNAL_GRACE_MAX_MS,
    Math.max(
      SYSTEM_AUDIO_SIGNAL_GRACE_MIN_MS,
      (60000 / bpm) * SYSTEM_AUDIO_SIGNAL_GRACE_BEATS,
    ),
  );
  return Math.max(0, Number(atMs) - lastBeatAtMs) <= graceMs;
}

export function resetBeatClockCaptureState(
  state: BeatClockState,
  overrides: Partial<BeatClockState> = {},
): BeatClockState {
  const lockedBpm = state.locked ? (state.lockBpm ?? state.bpm) : null;

  return {
    ...state,
    ...overrides,
    bpm: lockedBpm,
    confidence: lockedBpm ? 1 : 0,
    phase: 0,
    beatIndex: 0,
    lastBeatAtMs: null,
    energy: 0,
    bands: { low: 0, mid: 0, high: 0 },
    onset: false,
  };
}

function computeBeatPhase(
  atMs: number,
  bpm: number | null,
  lastBeatAtMs: number | null,
): number {
  if (!bpm || lastBeatAtMs === null) {
    return 0;
  }

  const interval = 60000 / bpm;
  const elapsed = Math.max(0, atMs - lastBeatAtMs);
  return Number(((elapsed % interval) / interval).toFixed(3));
}

function computeSignalConfidenceFloor(
  previousState: BeatClockState,
  atMs: number,
  bpm: number | null,
  energy: number,
  bands: Partial<FrequencyBands> | undefined,
  lastOnsetAtMs: number | null,
  onset: boolean,
): number {
  if (
    !bpm ||
    previousState.status !== "running" ||
    !hasAudioSignal(energy, bands, onset) ||
    lastOnsetAtMs === null
  ) {
    return 0;
  }

  const beatMs = 60000 / bpm;
  const recentWindowMs = Math.max(900, beatMs * RECENT_ONSET_BEATS);
  const hasRecentOnset = atMs - lastOnsetAtMs <= recentWindowMs;

  return hasRecentOnset ? SIGNAL_CONFIDENCE_FLOOR : 0;
}

function hasAudioSignal(
  energy: number,
  bands: Partial<FrequencyBands> | undefined,
  onset: boolean,
): boolean {
  return (
    onset ||
    energy >= 0.0015 ||
    (bands?.low ?? 0) >= 0.025 ||
    (bands?.mid ?? 0) >= 0.025 ||
    (bands?.high ?? 0) >= 0.025
  );
}

function hasUsableBeatSignal(state: BeatClockState): boolean {
  return (
    state.onset ||
    state.energy > MISSING_SIGNAL_ENERGY_THRESHOLD ||
    state.bands.low > MISSING_SIGNAL_BAND_THRESHOLD ||
    state.bands.mid > MISSING_SIGNAL_BAND_THRESHOLD ||
    state.bands.high > MISSING_SIGNAL_BAND_THRESHOLD
  );
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 0) {
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }

  return sorted[middle];
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.min(1, Math.max(0, value));
}

function roundBpm(value: number): number {
  return Number(value.toFixed(1));
}

function roundConfidence(value: number): number {
  return Number(clamp01(value).toFixed(2));
}
