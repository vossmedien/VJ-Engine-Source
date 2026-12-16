import { describe, expect, it } from "vitest";
import { shouldStartSoftLoop, softLoopWindowSeconds } from "./softLoop";

describe("soft loop timing", () => {
  it("uses a bounded pre-end window", () => {
    expect(softLoopWindowSeconds(2)).toBe(0.32);
    expect(softLoopWindowSeconds(5)).toBeCloseTo(0.35);
    expect(softLoopWindowSeconds(30)).toBe(0.56);
  });

  it("starts the soft loop shortly before the video reaches its end", () => {
    expect(
      shouldStartSoftLoop({
        currentTimeSeconds: 9.7,
        durationSeconds: 10,
      }),
    ).toBe(true);
    expect(
      shouldStartSoftLoop({
        currentTimeSeconds: 9.4,
        durationSeconds: 10,
      }),
    ).toBe(false);
  });

  it("ignores missing media duration", () => {
    expect(
      shouldStartSoftLoop({
        currentTimeSeconds: 1,
        durationSeconds: Number.NaN,
      }),
    ).toBe(false);
  });
});
