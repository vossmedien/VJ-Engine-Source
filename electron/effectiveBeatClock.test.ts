import { describe, expect, it } from "vitest";
import type { BridgeBeatClockState } from "./beatClockBridge";
import { EffectiveBeatClockFallback } from "./effectiveBeatClock";

describe("EffectiveBeatClockFallback", () => {
  it("exposes track BPM when system audio is running but silent", () => {
    const fallback = new EffectiveBeatClockFallback();
    const state = fallback.current(
      beatClockState({
        bands: { high: 0, low: 0, mid: 0 },
        bpm: null,
        confidence: 0,
        energy: 0,
        message: "System audio capture has no signal.",
      }),
      {
        bpm: 130,
        id: "manual-track",
        isPlaying: true,
        progressMs: 1500,
        title: "Insomnia",
      },
      10_000,
    );

    expect(state?.bpm).toBe(130);
    expect(state?.confidence).toBeGreaterThan(0.58);
    expect(state?.energy).toBeGreaterThan(0);
    expect(state?.message).toContain("Track BPM fallback");
    expect(fallback.bpmForTrackContext(state, null)).toBe(130);
  });

  it("projects playing track progress between provider polls", () => {
    const fallback = new EffectiveBeatClockFallback();
    const raw = beatClockState({
      bands: { high: 0, low: 0, mid: 0 },
      bpm: null,
      confidence: 0,
      energy: 0,
    });
    const context = {
      bpm: 120,
      id: "manual-track",
      isPlaying: true,
      progressMs: 1000,
      title: "Insomnia",
    };
    const first = fallback.current(raw, context, 10_000);
    const second = fallback.current(raw, context, 10_250);

    expect(first?.phase).toBe(0);
    expect(second?.phase).toBe(0.5);
    expect(second?.message).toContain("Track BPM fallback");
  });

  it("keeps a usable live system clock authoritative", () => {
    const fallback = new EffectiveBeatClockFallback();
    const raw = beatClockState({ bpm: 124, confidence: 0.82, energy: 0.22 });
    const state = fallback.current(raw, {
      bpm: 130,
      id: "track",
      title: "Track",
    });

    expect(state).toBe(raw);
  });

  it("does not report a fallback without track BPM", () => {
    const fallback = new EffectiveBeatClockFallback();
    const raw = beatClockState({ bpm: null, confidence: 0, energy: 0 });
    const state = fallback.current(raw, { id: "track", title: "Track" });

    expect(state).toBe(raw);
    expect(fallback.bpmForTrackContext(raw, null)).toBeNull();
  });
});

function beatClockState(
  patch: Partial<BridgeBeatClockState> = {},
): BridgeBeatClockState {
  return {
    bands: { high: 0.2, low: 0.8, mid: 0.4 },
    bpm: 128,
    confidence: 0.72,
    energy: 0.7,
    message: "running",
    mode: "system",
    onset: false,
    phase: 0.2,
    status: "running",
    visualOffsetMs: 0,
    ...patch,
  };
}
