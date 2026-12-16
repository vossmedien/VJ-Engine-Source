import type { BeatClockState, FrequencyBands } from "./beatClock";
import {
  selectTempoAwareSegmentPlan,
  type ClipTiming,
  type SegmentPlan,
} from "./schedulerTempoPlan";

export type { ClipTiming, SegmentPlan } from "./schedulerTempoPlan";

export type SchedulerIntervalBeats = 4 | 8 | 16 | 32 | 64 | 128 | 256 | 512;
export type SchedulerCrossfadeBeats = 1 | 2 | 4 | 8;
export type SegmentTargetBeats = number;
export type SchedulerStatus = "idle" | "locked" | "fallback";

export type SchedulerSettings = {
  enabled: boolean;
  shuffle: boolean;
  intervalBeats: SchedulerIntervalBeats;
  crossfadeBeats: SchedulerCrossfadeBeats;
  minConfidence: number;
  minPlaybackRate: number;
  maxPlaybackRate: number;
  maxClipLoops: number;
  effectIntensity: number;
  sensitivity: number;
  antiStrobe: boolean;
};

export type VisualEffectUniforms = {
  low: number;
  mid: number;
  high: number;
  energy: number;
  pulse: number;
  flash: number;
  bloom: number;
  contrast: number;
  saturation: number;
  hueRotateDeg: number;
};

export type VisualSyncFrame = {
  atMs: number;
  mode: SchedulerStatus;
  bpm: number | null;
  beatIndex: number;
  phase: number;
  confidence: number;
  uniforms: VisualEffectUniforms;
};

export type LayerPlaybackRates = Record<"A" | "B", number>;

export type VisualSyncState = {
  settings: SchedulerSettings;
  frame: VisualSyncFrame;
  layerPlaybackRates: LayerPlaybackRates;
  crossfadeMs: number;
  playlistAnchorClipId: string | null;
  pendingTrackContextKey: string | null;
  lastSwitchBeat: number | null;
  nextSwitchBeat: number | null;
  switchCount: number;
  status: SchedulerStatus;
  message: string;
};

export type BeatLockedPlaybackPlan = SegmentPlan & {
  targetTimeSeconds: number;
  driftSeconds: number;
  correctedPlaybackRate: number;
  shouldSeek: boolean;
};

export const DEFAULT_SCHEDULER_SETTINGS: SchedulerSettings = {
  enabled: true,
  shuffle: false,
  intervalBeats: 128,
  crossfadeBeats: 4,
  minConfidence: 0.58,
  minPlaybackRate: 1,
  maxPlaybackRate: 1,
  maxClipLoops: 1,
  effectIntensity: 0.78,
  sensitivity: 0.94,
  antiStrobe: true,
};

const TARGET_BEAT_CANDIDATES = [
  8, 16, 24, 32, 48, 64, 96, 128, 192, 256, 512,
] as const;
const IDLE_UNIFORMS: VisualEffectUniforms = {
  low: 0,
  mid: 0,
  high: 0,
  energy: 0,
  pulse: 0,
  flash: 0,
  bloom: 0,
  contrast: 1,
  saturation: 1,
  hueRotateDeg: 0,
};

const VALID_INTERVALS = new Set<SchedulerIntervalBeats>([
  4, 8, 16, 32, 64, 128, 256, 512,
]);
const VALID_CROSSFADE_BEATS = new Set<SchedulerCrossfadeBeats>([1, 2, 4, 8]);
const HARD_SYNC_DRIFT_SECONDS = 0.28;
const SOFT_SYNC_DRIFT_SECONDS = 0.045;
const MAX_SYNC_RATE_CORRECTION = 0.065;
const SOFT_LOCK_CONFIDENCE = 0.3;

export function createInitialVisualSyncState(
  overrides: Partial<VisualSyncState> = {},
): VisualSyncState {
  const settings = sanitizeSchedulerSettings(overrides.settings);
  const stateOverrides: Partial<VisualSyncState> = { ...overrides };
  delete stateOverrides.settings;

  return {
    frame: {
      atMs: 0,
      mode: "idle",
      bpm: null,
      beatIndex: 0,
      phase: 0,
      confidence: 0,
      uniforms: IDLE_UNIFORMS,
    },
    layerPlaybackRates: { A: 1, B: 1 },
    crossfadeMs: 1800,
    playlistAnchorClipId: null,
    pendingTrackContextKey: null,
    lastSwitchBeat: null,
    nextSwitchBeat: settings.intervalBeats,
    switchCount: 0,
    status: "idle",
    message: "Beat scheduler waiting for clock.",
    ...stateOverrides,
    settings,
  };
}

export function sanitizeSchedulerSettings(
  input: Partial<SchedulerSettings> | undefined,
): SchedulerSettings {
  const candidate = {
    ...DEFAULT_SCHEDULER_SETTINGS,
    ...(input ?? {}),
  };
  const intervalBeats = VALID_INTERVALS.has(candidate.intervalBeats)
    ? candidate.intervalBeats
    : DEFAULT_SCHEDULER_SETTINGS.intervalBeats;
  const minPlaybackRate = clamp(candidate.minPlaybackRate, 0.5, 1);
  const maxPlaybackRate = clamp(
    Math.max(candidate.maxPlaybackRate, minPlaybackRate),
    1,
    1.5,
  );

  return {
    enabled: Boolean(candidate.enabled),
    shuffle: Boolean(candidate.shuffle),
    intervalBeats,
    crossfadeBeats: VALID_CROSSFADE_BEATS.has(candidate.crossfadeBeats)
      ? candidate.crossfadeBeats
      : DEFAULT_SCHEDULER_SETTINGS.crossfadeBeats,
    minConfidence: round(clamp(candidate.minConfidence, 0, 1), 2),
    minPlaybackRate: round(minPlaybackRate, 2),
    maxPlaybackRate: round(maxPlaybackRate, 2),
    maxClipLoops: clampInt(candidate.maxClipLoops, 1, 12),
    effectIntensity: round(clamp(candidate.effectIntensity, 0, 1), 2),
    sensitivity: round(clamp(candidate.sensitivity, 0, 1), 2),
    antiStrobe: Boolean(candidate.antiStrobe),
  };
}

export function buildVisualSyncFrame(
  beatClock: BeatClockState,
  settings: SchedulerSettings,
  atMs: number,
): VisualSyncFrame {
  const sanitized = sanitizeSchedulerSettings(settings);
  const hasTempo = Boolean(beatClock.bpm);
  const canUseBeatLock = hasUsableBeatLock(beatClock, sanitized);
  const hasAudioSignal = hasUsableAudioSignal(beatClock);
  const mode: SchedulerStatus =
    hasTempo && sanitized.enabled
      ? canUseBeatLock
        ? "locked"
        : "fallback"
      : hasAudioSignal
        ? "fallback"
        : "idle";
  const uniforms = buildEffectUniforms(beatClock, sanitized, mode);

  return {
    atMs,
    mode,
    bpm: beatClock.bpm,
    beatIndex: beatClock.beatIndex,
    phase: beatClock.phase,
    confidence: beatClock.confidence,
    uniforms,
  };
}

export function shouldSwitchOnBeat(
  beatClock: BeatClockState,
  visual: Pick<VisualSyncState, "lastSwitchBeat" | "nextSwitchBeat">,
  settings: SchedulerSettings,
  activeClip?: ClipTiming | null,
): boolean {
  const sanitized = sanitizeSchedulerSettings(settings);
  const intervalBeats = switchIntervalBeatsForClip(
    activeClip ?? null,
    beatClock.bpm,
    sanitized,
  );

  if (
    !sanitized.enabled ||
    !beatClock.bpm ||
    !hasUsableBeatLock(beatClock, sanitized) ||
    beatClock.beatIndex <= 0
  ) {
    return false;
  }

  const lastSwitchBeat = visual.lastSwitchBeat;
  const hasStaleLastSwitch =
    lastSwitchBeat !== null && lastSwitchBeat > beatClock.beatIndex;
  const hasCurrentEpochLastSwitch =
    lastSwitchBeat !== null && !hasStaleLastSwitch;
  const intervalSwitchBeat = hasCurrentEpochLastSwitch
    ? lastSwitchBeat + intervalBeats
    : Math.ceil(beatClock.beatIndex / intervalBeats) * intervalBeats;
  const scheduledSwitchBeat =
    visual.nextSwitchBeat === null || hasStaleLastSwitch
      ? intervalSwitchBeat
      : Math.min(visual.nextSwitchBeat, intervalSwitchBeat);

  return (
    beatClock.beatIndex >= scheduledSwitchBeat &&
    visual.lastSwitchBeat !== beatClock.beatIndex
  );
}

export function nextSwitchBeat(
  beatIndex: number,
  intervalBeats: number,
  lastSwitchBeat: number | null = null,
): number {
  if (beatIndex < 0 || !Number.isFinite(beatIndex)) {
    return intervalBeats;
  }

  if (
    lastSwitchBeat !== null &&
    Number.isFinite(lastSwitchBeat) &&
    lastSwitchBeat <= Math.floor(beatIndex)
  ) {
    const baseBeat = Math.max(0, Math.floor(lastSwitchBeat));
    const elapsedBeats = Math.max(0, Math.floor(beatIndex) - baseBeat);
    const intervalsElapsed = Math.floor(elapsedBeats / intervalBeats) + 1;

    return baseBeat + intervalsElapsed * intervalBeats;
  }

  return Math.ceil((Math.floor(beatIndex) + 1) / intervalBeats) * intervalBeats;
}

export function switchIntervalBeatsForClip(
  clip: ClipTiming | null,
  bpm: number | null,
  settings: SchedulerSettings,
): number {
  const sanitized = sanitizeSchedulerSettings(settings);

  if (!clip || !bpm || bpm <= 0 || clip.durationSeconds <= 0) {
    return sanitized.intervalBeats;
  }

  const plan = selectSegmentPlan(clip, bpm, sanitized);
  const loopsBeforeInterval = Math.max(
    1,
    Math.floor(sanitized.intervalBeats / plan.targetBeats),
  );
  const loops = Math.min(sanitized.maxClipLoops, loopsBeforeInterval);
  const loopLimitedBeats = plan.targetBeats * loops;

  return Math.max(4, Math.min(sanitized.intervalBeats, loopLimitedBeats));
}

export function computeCrossfadeMs(
  bpm: number | null,
  crossfadeBeats: SchedulerCrossfadeBeats,
): number {
  if (!bpm || bpm <= 0) {
    return 1800;
  }

  const beatMs = 60000 / bpm;
  return Math.round(clamp(beatMs * crossfadeBeats, 360, 8000));
}

export function selectSegmentPlan(
  clip: ClipTiming | null,
  bpm: number | null,
  settings: SchedulerSettings,
): SegmentPlan {
  const sanitized = sanitizeSchedulerSettings(settings);

  if (!clip || !bpm || clip.durationSeconds <= 0) {
    return {
      targetBeats: sanitized.intervalBeats,
      targetSeconds: 0,
      rawPlaybackRate: 1,
      playbackRate: 1,
      clamped: false,
    };
  }

  const tempoAwarePlan = selectTempoAwareSegmentPlan(clip, bpm, sanitized);

  if (tempoAwarePlan) {
    return tempoAwarePlan;
  }

  const candidates = TARGET_BEAT_CANDIDATES.map((targetBeats) => {
    const targetSeconds = (60000 / bpm / 1000) * targetBeats;
    const rawPlaybackRate = clip.durationSeconds / targetSeconds;
    const clampedRate = clamp(
      rawPlaybackRate,
      sanitized.minPlaybackRate,
      sanitized.maxPlaybackRate,
    );
    const outOfBoundsPenalty =
      rawPlaybackRate < sanitized.minPlaybackRate ||
      rawPlaybackRate > sanitized.maxPlaybackRate
        ? 1
        : 0;

    return {
      targetBeats,
      targetSeconds,
      rawPlaybackRate,
      playbackRate: clampedRate,
      clamped: clampedRate !== rawPlaybackRate,
      score: Math.abs(Math.log(rawPlaybackRate)) + outOfBoundsPenalty,
    };
  });
  const best = candidates.reduce((currentBest, candidate) =>
    candidate.score < currentBest.score ? candidate : currentBest,
  );

  return {
    targetBeats: best.targetBeats,
    targetSeconds: round(best.targetSeconds, 3),
    rawPlaybackRate: round(best.rawPlaybackRate, 3),
    playbackRate: round(best.playbackRate, 3),
    clamped: best.clamped,
  };
}

export function buildLayerPlaybackRates(
  layers: Record<"A" | "B", ClipTiming | null>,
  bpm: number | null,
  settings: SchedulerSettings,
): LayerPlaybackRates {
  return {
    A: selectSegmentPlan(layers.A, bpm, settings).playbackRate,
    B: selectSegmentPlan(layers.B, bpm, settings).playbackRate,
  };
}

export function buildBeatLockedPlaybackPlan(
  clip: ClipTiming | null,
  frame: VisualSyncFrame,
  currentTimeSeconds: number,
  settings: SchedulerSettings,
): BeatLockedPlaybackPlan | null {
  if (
    !clip ||
    frame.mode !== "locked" ||
    !frame.bpm ||
    clip.durationSeconds <= 0
  ) {
    return null;
  }

  const sanitized = sanitizeSchedulerSettings(settings);
  const plan = selectSegmentPlan(clip, frame.bpm, sanitized);
  const beatPosition = frame.beatIndex + clamp01(frame.phase);
  const beatOffset = positiveModulo(beatPosition, plan.targetBeats);
  const targetTimeSeconds = round(
    (beatOffset / plan.targetBeats) * clip.durationSeconds,
    3,
  );
  const driftSeconds = circularDriftSeconds(
    currentTimeSeconds,
    targetTimeSeconds,
    clip.durationSeconds,
  );
  const driftAmount = Math.abs(driftSeconds);
  const correction =
    driftAmount <= SOFT_SYNC_DRIFT_SECONDS
      ? 0
      : clamp(
          driftSeconds * 0.18,
          -MAX_SYNC_RATE_CORRECTION,
          MAX_SYNC_RATE_CORRECTION,
        );
  const correctedPlaybackRate = clamp(plan.playbackRate + correction, 0.5, 1.5);

  return {
    ...plan,
    targetTimeSeconds,
    driftSeconds: round(driftSeconds, 3),
    correctedPlaybackRate: round(correctedPlaybackRate, 3),
    shouldSeek: driftAmount >= HARD_SYNC_DRIFT_SECONDS,
  };
}

function hasUsableBeatLock(
  beatClock: BeatClockState,
  settings: SchedulerSettings,
): boolean {
  if (!settings.enabled || !beatClock.bpm) {
    return false;
  }

  if (beatClock.confidence >= settings.minConfidence) {
    return true;
  }

  return (
    beatClock.mode === "system" &&
    beatClock.status === "running" &&
    beatClock.confidence >= SOFT_LOCK_CONFIDENCE &&
    hasUsableAudioSignal(beatClock)
  );
}

function hasUsableAudioSignal(beatClock: BeatClockState): boolean {
  return (
    beatClock.status === "running" &&
    (beatClock.energy >= 0.001 ||
      beatClock.onset ||
      beatClock.bands.low >= 0.02 ||
      beatClock.bands.mid >= 0.02 ||
      beatClock.bands.high >= 0.02)
  );
}

function buildEffectUniforms(
  beatClock: BeatClockState,
  settings: SchedulerSettings,
  mode: SchedulerStatus,
): VisualEffectUniforms {
  if (!settings.enabled || mode === "idle") {
    return IDLE_UNIFORMS;
  }

  const sensitivity = settings.sensitivity;
  const intensity = settings.effectIntensity;
  const confidenceWeight = mode === "locked" ? 1 : 0.78;
  const bands = scaleBands(beatClock.bands, sensitivity, confidenceWeight);
  const phasePulse = Math.max(0, 1 - beatClock.phase * 2.7);
  const onsetPulse = beatClock.onset ? 1 : 0;
  const bassPulse = clamp01(bands.low * 0.72 + beatClock.energy * 0.48);
  const pulse = clamp01(
    Math.max(phasePulse, onsetPulse, bassPulse) * intensity * confidenceWeight,
  );
  const energy = clamp01(beatClock.energy * sensitivity * confidenceWeight);
  const flashLimit = settings.antiStrobe ? 0.26 : 0.46;
  const flash = clamp(
    pulse * bands.high * (settings.antiStrobe ? 0.42 : 0.7),
    0,
    flashLimit,
  );
  const bloom = clamp01((bands.low * 0.68 + pulse * 0.48) * intensity);
  const saturationLimit = settings.antiStrobe ? 1.55 : 1.7;
  const saturation = round(
    clamp(1 + (bands.mid + pulse) * 0.3, 1, saturationLimit),
    3,
  );
  const contrast = round(1 + bloom * 0.22, 3);
  const hueRotateDeg = round((bands.high - bands.low) * 10 * intensity, 2);

  return {
    low: bands.low,
    mid: bands.mid,
    high: bands.high,
    energy: round(energy, 3),
    pulse: round(pulse, 3),
    flash: round(flash, 3),
    bloom: round(bloom, 3),
    contrast,
    saturation,
    hueRotateDeg,
  };
}

function scaleBands(
  bands: FrequencyBands,
  sensitivity: number,
  confidenceWeight: number,
): FrequencyBands {
  return {
    low: round(clamp01(bands.low * sensitivity * confidenceWeight), 3),
    mid: round(clamp01(bands.mid * sensitivity * confidenceWeight), 3),
    high: round(clamp01(bands.high * sensitivity * confidenceWeight), 3),
  };
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.min(max, Math.max(min, value));
}

function clampInt(value: number, min: number, max: number): number {
  return Math.round(clamp(value, min, max));
}

function circularDriftSeconds(
  currentSeconds: number,
  targetSeconds: number,
  durationSeconds: number,
): number {
  if (
    !Number.isFinite(currentSeconds) ||
    !Number.isFinite(targetSeconds) ||
    durationSeconds <= 0
  ) {
    return 0;
  }

  const halfDuration = durationSeconds / 2;
  let drift = targetSeconds - positiveModulo(currentSeconds, durationSeconds);

  if (drift > halfDuration) {
    drift -= durationSeconds;
  }

  if (drift < -halfDuration) {
    drift += durationSeconds;
  }

  return drift;
}

function positiveModulo(value: number, modulo: number): number {
  if (!Number.isFinite(value) || modulo <= 0) {
    return 0;
  }

  return ((value % modulo) + modulo) % modulo;
}

function round(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}
