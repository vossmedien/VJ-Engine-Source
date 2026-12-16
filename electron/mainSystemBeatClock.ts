import type { BridgeBeatClockState } from "./beatClockBridge";
import type { SystemAudioFrame } from "./systemAudioHelper";

const minBpm = 45;
const maxBpm = 200;
const minOnsetIntervalMs = 220;
const maxOnsets = 24;
const signalConfidenceFloor = 0.64;
const missingSignalEnergyThreshold = 0.002;
const missingSignalBandThreshold = 0.01;

export class MainSystemBeatClock {
  private onsetTimes: number[] = [];
  private smoothedLevel = 0.02;
  private previousLevel = 0;
  private lastOnsetAtMs: number | null = null;
  private state: BridgeBeatClockState | null = null;

  start(): BridgeBeatClockState {
    this.resetAnalysis();
    this.state = {
      mode: "system",
      status: "starting",
      bpm: null,
      confidence: 0,
      phase: 0,
      energy: 0,
      bands: { low: 0, mid: 0, high: 0 },
      onset: false,
      message: "Requesting system audio permission.",
      visualOffsetMs: this.state?.visualOffsetMs ?? 0,
    };
    return this.state;
  }

  stop(): BridgeBeatClockState {
    this.resetAnalysis();
    this.state = {
      mode: "idle",
      status: "idle",
      bpm: null,
      confidence: 0,
      phase: 0,
      energy: 0,
      bands: { low: 0, mid: 0, high: 0 },
      onset: false,
      message: "Audio engine stopped.",
      visualOffsetMs: this.state?.visualOffsetMs ?? 0,
    };
    return this.state;
  }

  error(message: string): BridgeBeatClockState {
    this.state = {
      ...(this.state ?? this.stop()),
      mode: "system",
      status: "error",
      confidence: 0,
      message,
    };
    return this.state;
  }

  updateFrame(
    frame: SystemAudioFrame,
    atMs = Date.now(),
  ): BridgeBeatClockState {
    const energy = clamp01(frame.energy);
    const bands = {
      low: clamp01(frame.bands.low),
      mid: clamp01(frame.bands.mid),
      high: clamp01(frame.bands.high),
    };
    const signalLevel = beatSignalLevel(energy, bands);
    const baseline = Math.max(0.006, this.smoothedLevel);
    const risingEdge = Math.max(0, signalLevel - this.previousLevel);
    const onset =
      signalLevel > baseline * 1.22 &&
      risingEdge > 0.012 &&
      (this.lastOnsetAtMs === null ||
        atMs - this.lastOnsetAtMs >= minOnsetIntervalMs);

    this.smoothedLevel = this.smoothedLevel * 0.88 + signalLevel * 0.12;
    this.previousLevel = signalLevel;

    if (onset) {
      this.lastOnsetAtMs = atMs;
      this.onsetTimes.push(atMs);

      if (this.onsetTimes.length > maxOnsets) {
        this.onsetTimes.shift();
      }
    }

    const estimated = estimateBpmFromOnsets(this.onsetTimes);
    const previousBpm = this.state?.bpm ?? null;
    const bpm = estimated.bpm ?? previousBpm;
    const hasSignal = hasUsableSignal(energy, bands, onset);
    const confidence = confidenceForFrame({
      bpm,
      estimatedConfidence: estimated.confidence,
      hasSignal,
      lastOnsetAtMs: this.lastOnsetAtMs,
      atMs,
      previousConfidence: this.state?.confidence ?? 0,
    });
    const stale = !hasSignal && confidence <= 0.01;
    const nextBpm = stale ? null : bpm;

    this.state = {
      mode: "system",
      status: "running",
      bpm: nextBpm,
      confidence,
      phase: computePhase(atMs, nextBpm, this.lastOnsetAtMs),
      energy,
      bands,
      onset,
      message: stale
        ? "System audio capture has no signal."
        : "System audio capture running.",
      visualOffsetMs: this.state?.visualOffsetMs ?? 0,
    };

    return this.state;
  }

  current(): BridgeBeatClockState | null {
    return this.state;
  }

  private resetAnalysis(): void {
    this.onsetTimes = [];
    this.smoothedLevel = 0.02;
    this.previousLevel = 0;
    this.lastOnsetAtMs = null;
  }
}

function beatSignalLevel(
  energy: number,
  bands: BridgeBeatClockState["bands"],
): number {
  return clamp01(
    Math.max(energy, bands.low * 0.52 + bands.mid * 0.24 + bands.high * 0.08),
  );
}

function estimateBpmFromOnsets(onsetTimesMs: number[]): {
  bpm: number | null;
  confidence: number;
} {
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
  const bpm = normalizeBpm(60000 / medianInterval);

  if (!bpm) {
    return { bpm: null, confidence: 0 };
  }

  const mean =
    intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
  const variance =
    intervals.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
    intervals.length;
  const stability = clamp01(1 - (Math.sqrt(variance) / mean) * 4);
  const sampleStrength = clamp01(intervals.length / 10);

  return {
    bpm,
    confidence: round(stability * sampleStrength),
  };
}

function confidenceForFrame({
  bpm,
  estimatedConfidence,
  hasSignal,
  lastOnsetAtMs,
  atMs,
  previousConfidence,
}: {
  bpm: number | null;
  estimatedConfidence: number;
  hasSignal: boolean;
  lastOnsetAtMs: number | null;
  atMs: number;
  previousConfidence: number;
}): number {
  if (!bpm || lastOnsetAtMs === null) {
    return 0;
  }

  const beatMs = 60000 / bpm;
  const hasRecentOnset = atMs - lastOnsetAtMs <= Math.max(900, beatMs * 4);
  const retained = previousConfidence * 0.985;

  if (!hasSignal) {
    return hasRecentOnset ? round(retained) : 0;
  }

  return round(
    Math.max(
      estimatedConfidence,
      hasRecentOnset ? signalConfidenceFloor : 0,
      retained,
    ),
  );
}

function normalizeBpm(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }

  let bpm = value;

  while (bpm < minBpm) {
    bpm *= 2;
  }

  while (bpm > maxBpm) {
    bpm /= 2;
  }

  return bpm >= minBpm && bpm <= maxBpm ? roundBpm(bpm) : null;
}

function hasUsableSignal(
  energy: number,
  bands: BridgeBeatClockState["bands"],
  onset: boolean,
): boolean {
  return (
    onset ||
    energy >= missingSignalEnergyThreshold ||
    bands.low >= missingSignalBandThreshold ||
    bands.mid >= missingSignalBandThreshold ||
    bands.high >= missingSignalBandThreshold
  );
}

function computePhase(
  atMs: number,
  bpm: number | null,
  lastOnsetAtMs: number | null,
): number {
  if (!bpm || lastOnsetAtMs === null) {
    return 0;
  }

  const interval = 60000 / bpm;
  return round((Math.max(0, atMs - lastOnsetAtMs) % interval) / interval, 3);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function roundBpm(value: number): number {
  return Math.round(value * 10) / 10;
}

function round(value: number, precision = 2): number {
  const factor = 10 ** precision;
  return Math.round(clamp01(value) * factor) / factor;
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
