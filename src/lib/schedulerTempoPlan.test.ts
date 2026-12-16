import { describe, expect, it } from "vitest";
import {
  normalizeTempoToReference,
  selectTempoAwareSegmentPlan,
} from "./schedulerTempoPlan";

const settings = {
  minPlaybackRate: 0.75,
  maxPlaybackRate: 1.25,
};

describe("tempo-aware segment planning", () => {
  it("returns no plan without valid source tempo metadata", () => {
    expect(
      selectTempoAwareSegmentPlan({ durationSeconds: 8 }, 128, settings),
    ).toBeNull();
    expect(normalizeTempoToReference(Number.NaN, 128)).toBeNull();
  });

  it("adapts a rhythm-tagged clip to the live tempo on whole beats", () => {
    const plan = selectTempoAwareSegmentPlan(
      { durationSeconds: 8, bpm: 120 },
      132,
      settings,
    );

    expect(plan).toMatchObject({
      targetBeats: 16,
      targetSeconds: 7.273,
      playbackRate: 1.1,
      clamped: false,
    });
  });

  it("normalizes half-time source metadata against the live tempo", () => {
    expect(normalizeTempoToReference(64, 128)).toBe(128);
    expect(
      selectTempoAwareSegmentPlan(
        { durationSeconds: 8, bpm: 64 },
        128,
        settings,
      ),
    ).toMatchObject({
      targetBeats: 17,
      playbackRate: 1.004,
    });
  });
});
