import { describe, expect, it } from "vitest";
import { MainSystemBeatClock } from "./mainSystemBeatClock";

describe("MainSystemBeatClock", () => {
  it("estimates BPM from native system audio frames in the main process", () => {
    const clock = new MainSystemBeatClock();
    clock.start();
    const interval = 60000 / 124;
    let nextBeatAtMs = 0;
    let state = clock.current();

    for (let index = 0; index < 260; index += 1) {
      const atMs = index * 33;
      const beatPulse = atMs >= nextBeatAtMs;

      if (beatPulse) {
        nextBeatAtMs += interval;
      }

      state = clock.updateFrame(
        {
          energy: beatPulse ? 0.52 : 0.08,
          bands: {
            low: beatPulse ? 0.86 : 0.18,
            mid: beatPulse ? 0.58 : 0.22,
            high: beatPulse ? 0.32 : 0.16,
          },
        },
        atMs,
      );
    }

    expect(state?.bpm).toBeGreaterThan(120);
    expect(state?.bpm).toBeLessThan(128);
    expect(state?.confidence).toBeGreaterThanOrEqual(0.64);
  });

  it("clears stale BPM when system audio frames lose signal", () => {
    const clock = new MainSystemBeatClock();
    clock.start();
    const firstState = clock.updateFrame(
      {
        energy: 0.3,
        bands: { low: 0.8, mid: 0.4, high: 0.2 },
      },
      1000,
    );

    expect(firstState.message).toBe("System audio capture running.");

    const silentState = clock.updateFrame(
      {
        energy: 0,
        bands: { low: 0, mid: 0, high: 0 },
      },
      1400,
    );

    expect(silentState.bpm).toBeNull();
    expect(silentState.confidence).toBe(0);
    expect(silentState.message).toBe("System audio capture has no signal.");
  });

  it("retains an established tempo through a short silent frame", () => {
    const clock = new MainSystemBeatClock();
    clock.start();
    const interval = 500;
    let state = clock.current();

    for (let index = 0; index < 8; index += 1) {
      const atMs = index * interval;
      state = clock.updateFrame(
        {
          energy: 0.5,
          bands: { low: 0.82, mid: 0.5, high: 0.2 },
        },
        atMs,
      );
      clock.updateFrame(
        {
          energy: 0.01,
          bands: { low: 0.01, mid: 0.01, high: 0.01 },
        },
        atMs + 100,
      );
    }

    expect(state?.bpm).toBe(120);
    const silentState = clock.updateFrame(
      {
        energy: 0,
        bands: { low: 0, mid: 0, high: 0 },
      },
      3700,
    );

    expect(silentState.bpm).toBe(120);
    expect(silentState.confidence).toBeGreaterThan(0);
    expect(silentState.message).toBe("System audio capture running.");
  });
});
