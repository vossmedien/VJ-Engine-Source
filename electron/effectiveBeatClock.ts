import type { BridgeBeatClockState } from "./beatClockBridge";
import type { SchedulerTrackContext } from "./playerState";

type Anchor = {
  key: string;
  startedAtMs: number;
};

const fallbackConfidence = 0.62;

export class EffectiveBeatClockFallback {
  private anchor: Anchor | null = null;

  current(
    rawState: BridgeBeatClockState | null,
    trackContext: SchedulerTrackContext | null,
    atMs = Date.now(),
  ): BridgeBeatClockState | null {
    if (!rawState || !needsTrackFallback(rawState)) {
      this.anchor = null;
      return rawState;
    }

    const bpm = normalizeBpm(trackContext?.bpm);
    const key = trackFallbackKey(trackContext);

    if (!bpm || !key) {
      this.anchor = null;
      return rawState;
    }

    if (this.anchor?.key !== key) {
      this.anchor = { key, startedAtMs: atMs };
    }

    const beatMs = 60000 / bpm;
    const progressMs = trackProgressMs(trackContext, atMs, this.anchor);
    const phase = Number(((progressMs % beatMs) / beatMs).toFixed(3));

    return {
      ...rawState,
      status: "running",
      bpm,
      confidence: fallbackConfidence,
      phase,
      energy: Math.max(rawState.energy, 0.12),
      bands: {
        low: Math.max(rawState.bands.low, 0.22),
        mid: Math.max(rawState.bands.mid, 0.12),
        high: Math.max(rawState.bands.high, 0.06),
      },
      onset: false,
      message: `Track BPM fallback active at ${bpm} BPM.`,
    };
  }

  bpmForTrackContext(
    rawState: BridgeBeatClockState | null,
    trackContext: SchedulerTrackContext | null,
  ): number | null {
    return beatClockBpmForTrackContext(this.current(rawState, trackContext));
  }
}

export function beatClockBpmForTrackContext(
  state: BridgeBeatClockState | null,
): number | null {
  if (
    !state ||
    state.status !== "running" ||
    state.mode === "simulator" ||
    state.confidence < 0.45
  ) {
    return null;
  }

  return normalizeBpm(state.bpm);
}

function needsTrackFallback(state: BridgeBeatClockState): boolean {
  return (
    state.status === "running" &&
    state.mode === "system" &&
    (!state.bpm ||
      state.confidence < 0.45 ||
      (state.energy <= 0.002 &&
        state.bands.low <= 0.002 &&
        state.bands.mid <= 0.002 &&
        state.bands.high <= 0.002))
  );
}

function trackFallbackKey(context: SchedulerTrackContext | null): string {
  if (!context || !normalizeBpm(context.bpm)) {
    return "";
  }

  return context.trackId || context.id || context.title;
}

function trackProgressMs(
  context: SchedulerTrackContext | null,
  atMs: number,
  anchor: Anchor,
): number {
  const elapsedMs = Math.max(0, atMs - anchor.startedAtMs);

  if (Number.isFinite(context?.progressMs)) {
    const baseProgressMs = Math.max(0, Number(context?.progressMs));

    return context?.isPlaying ? baseProgressMs + elapsedMs : baseProgressMs;
  }

  return elapsedMs;
}

function normalizeBpm(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }

  let bpm = value;

  while (bpm < 40) {
    bpm *= 2;
  }

  while (bpm > 220) {
    bpm /= 2;
  }

  if (bpm < 40 || bpm > 220) {
    return null;
  }

  return Math.round(bpm * 10) / 10;
}
