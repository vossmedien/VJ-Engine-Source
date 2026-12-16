import { describe, expect, it } from "vitest";
import {
  BeatEstimator,
  SYSTEM_AUDIO_NO_SIGNAL_MESSAGE,
  applyBpmLock,
  createInitialBeatClockState,
  estimateBpmFromOnsets,
  hasMissingSystemAudioSignal,
  normalizeBpm,
  normalizeBeatClockSignalState,
  releaseBpmLock,
  resetBeatClockCaptureState,
  setVisualOffset,
  tapTempo,
} from "./beatClock";

describe("beat clock", () => {
  it("normalizes extreme half-time and double-time values into a broad range", () => {
    expect(normalizeBpm(32)).toBe(64);
    expect(normalizeBpm(62)).toBe(62);
    expect(normalizeBpm(248)).toBe(124);
    expect(normalizeBpm(90)).toBe(90);
    expect(normalizeBpm(124)).toBe(124);
  });

  it("estimates BPM and confidence from stable onset times", () => {
    const interval = 60000 / 124;
    const onsets = Array.from(
      { length: 16 },
      (_value, index) => index * interval,
    );
    const result = estimateBpmFromOnsets(onsets);

    expect(result.bpm).toBe(124);
    expect(result.confidence).toBeGreaterThan(0.8);
  });

  it("keeps hip-hop tempos in range instead of discarding them", () => {
    const interval = 60000 / 90;
    const onsets = Array.from(
      { length: 16 },
      (_value, index) => index * interval,
    );
    const result = estimateBpmFromOnsets(onsets);

    expect(result.bpm).toBe(90);
    expect(result.confidence).toBeGreaterThan(0.8);
  });

  it("keeps slow yoga and downtempo tempos in range", () => {
    const interval = 60000 / 55;
    const onsets = Array.from(
      { length: 16 },
      (_value, index) => index * interval,
    );
    const result = estimateBpmFromOnsets(onsets);

    expect(result.bpm).toBe(55);
    expect(result.confidence).toBeGreaterThan(0.8);
  });

  it("tracks synthetic energy pulses with a BeatEstimator", () => {
    const estimator = new BeatEstimator();
    let state = createInitialBeatClockState({
      mode: "simulator",
      status: "running",
    });
    const interval = 60000 / 124;

    for (let index = 0; index < 20; index += 1) {
      state = estimator.update(state, {
        atMs: index * interval,
        energy: index % 2 === 0 ? 0.9 : 0.12,
        bands: { low: 0.8, mid: 0.3, high: 0.15 },
      });
    }

    expect(state.bpm).toBe(124);
    expect(state.confidence).toBeGreaterThan(0.5);
    expect(state.bands.low).toBe(0.8);
    expect(state.beatIndex).toBeGreaterThan(18);
  });

  it("projects beat index from a known tempo between detected onsets", () => {
    const estimator = new BeatEstimator();
    const interval = 60000 / 124;
    let state = createInitialBeatClockState({
      bpm: 124,
      confidence: 0.8,
      mode: "system",
      status: "running",
    });

    state = estimator.update(state, {
      atMs: 0,
      energy: 0.9,
      bands: { low: 0.8, mid: 0.3, high: 0.15 },
    });
    state = estimator.update(state, {
      atMs: interval * 4 + 10,
      energy: 0.04,
      bands: { low: 0.03, mid: 0.02, high: 0.01 },
    });

    expect(state.onset).toBe(false);
    expect(state.beatIndex).toBe(5);
  });

  it("keeps a usable live confidence when a known tempo has fresh signal", () => {
    const estimator = new BeatEstimator();
    let state = createInitialBeatClockState({
      mode: "live",
      status: "running",
      bpm: 124,
      confidence: 0,
    });

    state = estimator.update(state, {
      atMs: 1000,
      energy: 0.88,
      bands: { low: 0.74, mid: 0.32, high: 0.11 },
    });

    expect(state.bpm).toBe(124);
    expect(state.onset).toBe(true);
    expect(state.confidence).toBeGreaterThanOrEqual(0.58);
  });

  it("normalizes silent system audio to a no-signal state", () => {
    const state = normalizeBeatClockSignalState(
      createInitialBeatClockState({
        bpm: null,
        confidence: 0,
        energy: 0,
        message: "Beat onset detected.",
        mode: "system",
        status: "running",
      }),
    );

    expect(hasMissingSystemAudioSignal(state)).toBe(true);
    expect(state.message).toBe(SYSTEM_AUDIO_NO_SIGNAL_MESSAGE);
    expect(state.onset).toBe(false);
    expect(state.phase).toBe(0);
  });

  it("clears stale system audio BPM when the signal drops out", () => {
    const state = normalizeBeatClockSignalState(
      createInitialBeatClockState({
        beatIndex: 12,
        bpm: 122.3,
        confidence: 0,
        energy: 0,
        lastBeatAtMs: 1000,
        message: "System audio capture running.",
        mode: "system",
        phase: 0.7,
        status: "running",
      }),
    );

    expect(hasMissingSystemAudioSignal(state)).toBe(true);
    expect(state.bpm).toBeNull();
    expect(state.message).toBe(SYSTEM_AUDIO_NO_SIGNAL_MESSAGE);
    expect(state.phase).toBe(0);
  });

  it("retains a recent system tempo through a short silent beat gap", () => {
    const state = normalizeBeatClockSignalState(
      createInitialBeatClockState({
        bpm: 120,
        confidence: 0,
        energy: 0,
        lastBeatAtMs: 1000,
        message: "System audio capture running.",
        mode: "system",
        status: "running",
      }),
      2200,
    );

    expect(hasMissingSystemAudioSignal(state, 2200)).toBe(false);
    expect(state.bpm).toBe(120);
    expect(state.message).toBe("System audio capture running.");
  });

  it("keeps active system audio out of the no-signal state", () => {
    const state = normalizeBeatClockSignalState(
      createInitialBeatClockState({
        bpm: 124,
        confidence: 0.64,
        energy: 0.24,
        message: SYSTEM_AUDIO_NO_SIGNAL_MESSAGE,
        mode: "system",
        status: "running",
        bands: { low: 0.18, mid: 0.06, high: 0.03 },
      }),
    );

    expect(hasMissingSystemAudioSignal(state)).toBe(false);
    expect(state.message).toBe("System audio capture running.");
  });

  it("clears stale simulator metrics when starting a real capture source", () => {
    const state = resetBeatClockCaptureState(
      createInitialBeatClockState({
        beatIndex: 12,
        bpm: 124,
        confidence: 1,
        energy: 0.8,
        lastBeatAtMs: 1234,
        message: "Simulator running at 124 BPM.",
        mode: "simulator",
        phase: 0.42,
        status: "running",
      }),
      {
        mode: "system",
        status: "starting",
        message: "Requesting system audio permission.",
      },
    );

    expect(state.bpm).toBeNull();
    expect(state.confidence).toBe(0);
    expect(state.energy).toBe(0);
    expect(state.phase).toBe(0);
    expect(state.beatIndex).toBe(0);
    expect(state.lastBeatAtMs).toBeNull();
    expect(state.mode).toBe("system");
  });

  it("ignores quiet simulator filler frames between exact beat pulses", () => {
    const estimator = new BeatEstimator();
    let state = createInitialBeatClockState({
      mode: "simulator",
      status: "running",
    });
    const interval = 60000 / 124;
    const frameStepMs = 33;
    const frameCount = 220;
    let nextBeatAtMs = 0;

    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      const nowMs = frameIndex * frameStepMs;
      let atMs = nowMs;
      let energy = 0.01;

      if (nowMs >= nextBeatAtMs) {
        atMs = nextBeatAtMs;
        energy = 0.92;
        nextBeatAtMs += interval;

        while (nextBeatAtMs < nowMs) {
          nextBeatAtMs += interval;
        }
      }

      state = estimator.update(state, {
        atMs,
        energy,
        bands: { low: energy > 0.5 ? 0.9 : 0.2, mid: 0.2, high: 0.08 },
      });
    }

    const elapsedMs = (frameCount - 1) * frameStepMs;
    const expectedBeats = Math.floor(elapsedMs / interval) + 1;

    expect(state.beatIndex).toBe(expectedBeats);
    expect(state.bpm).toBe(124);
    expect(state.confidence).toBeGreaterThan(0.8);
  });

  it("computes tap tempo from recent taps", () => {
    const interval = 60000 / 126;
    const taps = Array.from(
      { length: 6 },
      (_value, index) => 1000 + index * interval,
    );
    const result = tapTempo(taps);

    expect(result.bpm).toBe(126);
    expect(result.confidence).toBeGreaterThan(0.7);
  });

  it("locks, releases, and clamps visual offset", () => {
    const base = createInitialBeatClockState({ bpm: 123.9 });
    const locked = applyBpmLock(base, null);
    const released = releaseBpmLock(locked);
    const offset = setVisualOffset(released, 980);

    expect(locked.locked).toBe(true);
    expect(locked.bpm).toBe(123.9);
    expect(released.locked).toBe(false);
    expect(offset.visualOffsetMs).toBe(500);
  });
});
