import {
  createInitialBeatClockState,
  normalizeBpm,
  type BeatClockState,
} from "./beatClock";

export type TrackBeatFallbackContext = {
  bpm?: number;
  id?: string;
  isPlaying?: boolean;
  progressMs?: number;
  title?: string;
  trackId?: string;
};

export type TrackBeatFallbackAnchor = {
  key: string;
  startedAtMs: number;
  beatIndex: number;
  progressMs: number;
};

const FALLBACK_CONFIDENCE = 0.62;

export function createTrackBeatFallbackAnchor({
  beatClock,
  context,
  key,
  startedAtMs,
}: {
  beatClock: BeatClockState;
  context: TrackBeatFallbackContext | null | undefined;
  key: string;
  startedAtMs: number;
}): TrackBeatFallbackAnchor {
  const bpm = normalizeBpm(Number(context?.bpm));
  const beatMs = bpm ? 60000 / bpm : 0;
  const progressMs = Number.isFinite(context?.progressMs)
    ? Math.max(0, Number(context?.progressMs))
    : beatMs > 0
      ? Math.max(0, (beatClock.beatIndex + beatClock.phase) * beatMs)
      : 0;

  return {
    beatIndex: Math.max(0, Math.floor(beatClock.beatIndex)),
    key,
    progressMs,
    startedAtMs,
  };
}

export function trackBeatFallbackKey(
  context: TrackBeatFallbackContext | null | undefined,
): string {
  if (!context || !normalizeBpm(Number(context.bpm))) {
    return "";
  }

  return context.trackId || context.id || context.title || "track-context";
}

export function needsTrackBeatFallback(beatClock: BeatClockState): boolean {
  return (
    !beatClock.bpm ||
    beatClock.confidence < 0.45 ||
    (beatClock.mode === "system" &&
      beatClock.status === "running" &&
      beatClock.energy <= 0.002 &&
      beatClock.bands.low <= 0.002 &&
      beatClock.bands.mid <= 0.002 &&
      beatClock.bands.high <= 0.002)
  );
}

export function buildTrackBeatFallbackClock({
  anchor,
  atMs,
  beatClock,
  context,
  force = false,
}: {
  anchor: TrackBeatFallbackAnchor;
  atMs: number;
  beatClock: BeatClockState;
  context: TrackBeatFallbackContext | null | undefined;
  force?: boolean;
}): BeatClockState | null {
  const bpm = normalizeBpm(Number(context?.bpm));

  if (!context || !bpm || (!force && !needsTrackBeatFallback(beatClock))) {
    return null;
  }

  const beatMs = 60000 / bpm;
  const progressMs = projectedProgressMs(context, atMs, anchor);
  const elapsedBeats = Math.max(
    0,
    Math.floor((progressMs - anchor.progressMs) / beatMs),
  );
  const beatIndex = Math.max(0, Math.floor(anchor.beatIndex)) + elapsedBeats;
  const phase = Number(((progressMs % beatMs) / beatMs).toFixed(3));

  return {
    ...createInitialBeatClockState({
      mode: beatClock.mode === "idle" ? "system" : beatClock.mode,
      status: "running",
      visualOffsetMs: beatClock.visualOffsetMs,
    }),
    bpm,
    confidence: FALLBACK_CONFIDENCE,
    phase,
    beatIndex,
    lastBeatAtMs: atMs - phase * beatMs,
    energy: Math.max(beatClock.energy, 0.12),
    bands: {
      low: Math.max(beatClock.bands.low, 0.22),
      mid: Math.max(beatClock.bands.mid, 0.12),
      high: Math.max(beatClock.bands.high, 0.06),
    },
    message: `Track BPM fallback active at ${bpm} BPM.`,
  };
}

function projectedProgressMs(
  context: TrackBeatFallbackContext,
  atMs: number,
  anchor: TrackBeatFallbackAnchor,
): number {
  const elapsedMs = Math.max(0, atMs - anchor.startedAtMs);
  const baseProgressMs = Math.max(0, anchor.progressMs);

  return context.isPlaying === false
    ? baseProgressMs
    : baseProgressMs + elapsedMs;
}
