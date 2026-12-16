import { describe, expect, it } from "vitest";
import { beatClockBpmForTrackContext } from "./liveBpmFallback";
import type { BridgeBeatClockState } from "./beatClockBridge";

describe("beatClockBpmForTrackContext", () => {
  it("uses a stable live/system BeatClock tempo", () => {
    expect(beatClockBpmForTrackContext(beatClockState({ bpm: 132.64 }))).toBe(
      132.6,
    );
  });

  it("ignores simulator, weak confidence, and implausible tempos", () => {
    expect(
      beatClockBpmForTrackContext(
        beatClockState({ bpm: 132, mode: "simulator" }),
      ),
    ).toBeNull();
    expect(
      beatClockBpmForTrackContext(
        beatClockState({ bpm: 132, confidence: 0.3 }),
      ),
    ).toBeNull();
    expect(
      beatClockBpmForTrackContext(beatClockState({ bpm: 260 })),
    ).toBeNull();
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
    onset: true,
    phase: 0.2,
    status: "running",
    visualOffsetMs: 0,
    ...patch,
  };
}
