import { describe, expect, it } from "vitest";
import { createInitialBeatClockState } from "./beatClock";
import {
  DEFAULT_SCHEDULER_SETTINGS,
  buildBeatLockedPlaybackPlan,
  buildLayerPlaybackRates,
  buildVisualSyncFrame,
  computeCrossfadeMs,
  createInitialVisualSyncState,
  nextSwitchBeat,
  sanitizeSchedulerSettings,
  selectSegmentPlan,
  shouldSwitchOnBeat,
  switchIntervalBeatsForClip,
} from "./scheduler";

describe("beat scheduler", () => {
  it("switches only on configured quantized beat boundaries", () => {
    const settings = {
      ...DEFAULT_SCHEDULER_SETTINGS,
      intervalBeats: 8 as const,
    };
    const visual = createInitialVisualSyncState({ settings });

    expect(
      shouldSwitchOnBeat(
        createInitialBeatClockState({
          bpm: 124,
          confidence: 0.9,
          beatIndex: 7,
        }),
        visual,
        settings,
      ),
    ).toBe(false);

    expect(
      shouldSwitchOnBeat(
        createInitialBeatClockState({
          bpm: 124,
          confidence: 0.9,
          beatIndex: 8,
        }),
        visual,
        settings,
      ),
    ).toBe(true);

    expect(
      shouldSwitchOnBeat(
        createInitialBeatClockState({
          bpm: 124,
          confidence: 0.9,
          beatIndex: 8,
        }),
        { lastSwitchBeat: 8, nextSwitchBeat: null },
        settings,
      ),
    ).toBe(false);
  });

  it("switches on an earlier explicitly scheduled beat", () => {
    const settings = {
      ...DEFAULT_SCHEDULER_SETTINGS,
      intervalBeats: 128 as const,
    };
    const visual = createInitialVisualSyncState({
      nextSwitchBeat: 16,
      settings,
    });

    expect(
      shouldSwitchOnBeat(
        createInitialBeatClockState({
          bpm: 132,
          confidence: 0.9,
          beatIndex: 16,
        }),
        visual,
        settings,
      ),
    ).toBe(true);
  });

  it("falls back without automatic switching when confidence is low", () => {
    const settings = DEFAULT_SCHEDULER_SETTINGS;
    const lowConfidenceBeat = createInitialBeatClockState({
      bpm: 124,
      confidence: 0.2,
      beatIndex: 8,
      phase: 0,
      energy: 0.8,
      bands: { low: 0.8, mid: 0.6, high: 0.9 },
      onset: true,
    });
    const frame = buildVisualSyncFrame(lowConfidenceBeat, settings, 1000);

    expect(
      shouldSwitchOnBeat(
        lowConfidenceBeat,
        createInitialVisualSyncState(),
        settings,
      ),
    ).toBe(false);
    expect(frame.mode).toBe("fallback");
    expect(frame.uniforms.pulse).toBeGreaterThan(0.35);
  });

  it("keeps switching with a usable system tempo and clear audio signal", () => {
    const settings = {
      ...DEFAULT_SCHEDULER_SETTINGS,
      intervalBeats: 8 as const,
    };
    const beatClock = createInitialBeatClockState({
      mode: "system",
      status: "running",
      bpm: 132.5,
      confidence: 0.33,
      beatIndex: 8,
      energy: 0.11,
      bands: { low: 0.32, mid: 0.28, high: 0.21 },
    });
    const frame = buildVisualSyncFrame(beatClock, settings, 1000);

    expect(frame.mode).toBe("locked");
    expect(
      shouldSwitchOnBeat(beatClock, createInitialVisualSyncState(), settings),
    ).toBe(true);
  });

  it("keeps effects reactive while audio is running before BPM is known", () => {
    const frame = buildVisualSyncFrame(
      createInitialBeatClockState({
        mode: "live",
        status: "running",
        bpm: null,
        energy: 0.04,
        bands: { low: 0.55, mid: 0.18, high: 0.04 },
      }),
      DEFAULT_SCHEDULER_SETTINGS,
      1000,
    );

    expect(frame.mode).toBe("fallback");
    expect(frame.bpm).toBeNull();
    expect(frame.uniforms.energy).toBeGreaterThan(0);
    expect(frame.uniforms.low).toBeGreaterThan(0);
  });

  it("makes bass-heavy fallback frames visibly drive pulse and bloom", () => {
    const frame = buildVisualSyncFrame(
      createInitialBeatClockState({
        mode: "live",
        status: "running",
        bpm: 126,
        confidence: 0.32,
        phase: 0.38,
        energy: 0.5,
        bands: { low: 0.78, mid: 0.22, high: 0.08 },
      }),
      DEFAULT_SCHEDULER_SETTINGS,
      1000,
    );

    expect(frame.mode).toBe("fallback");
    expect(frame.uniforms.pulse).toBeGreaterThan(0.38);
    expect(frame.uniforms.bloom).toBeGreaterThan(0.35);
  });

  it("keeps playback rate within safe bounds while selecting beat-length segments", () => {
    const settings = {
      ...DEFAULT_SCHEDULER_SETTINGS,
      minPlaybackRate: 0.82,
      maxPlaybackRate: 1.18,
    };
    const plan = selectSegmentPlan({ durationSeconds: 6 }, 120, settings);
    const longClipPlan = selectSegmentPlan(
      { durationSeconds: 40 },
      124,
      settings,
    );
    const rates = buildLayerPlaybackRates(
      {
        A: { durationSeconds: 6 },
        B: { durationSeconds: 40 },
      },
      124,
      settings,
    );

    expect(plan.targetBeats).toBe(16);
    expect(plan.playbackRate).toBeGreaterThanOrEqual(0.82);
    expect(plan.playbackRate).toBeLessThanOrEqual(1.18);
    expect(longClipPlan.targetBeats).toBe(96);
    expect(longClipPlan.playbackRate).toBe(0.861);
    expect(rates.A).toBeGreaterThanOrEqual(0.82);
    expect(rates.B).toBeLessThanOrEqual(1.18);
  });

  it("adapts a rhythm-tagged clip to the live tempo on whole beats", () => {
    const settings = {
      ...DEFAULT_SCHEDULER_SETTINGS,
      minPlaybackRate: 0.75,
      maxPlaybackRate: 1.25,
    };
    const originalTempo = selectSegmentPlan(
      { durationSeconds: 8, bpm: 120 },
      120,
      settings,
    );
    const fasterTempo = selectSegmentPlan(
      { durationSeconds: 8, bpm: 120 },
      132,
      settings,
    );

    expect(originalTempo.targetBeats).toBe(16);
    expect(originalTempo.playbackRate).toBe(1);
    expect(fasterTempo.targetBeats).toBe(16);
    expect(fasterTempo.playbackRate).toBe(1.1);
  });

  it("normalizes half-time clip metadata before adapting playback speed", () => {
    const plan = selectSegmentPlan({ durationSeconds: 8, bpm: 64 }, 128, {
      ...DEFAULT_SCHEDULER_SETTINGS,
      minPlaybackRate: 0.75,
      maxPlaybackRate: 1.25,
    });

    expect(plan.targetBeats).toBe(17);
    expect(plan.playbackRate).toBeCloseTo(1.004, 3);
  });

  it("maps locked beat phase onto intrinsic video time", () => {
    const frame = buildVisualSyncFrame(
      createInitialBeatClockState({
        bpm: 120,
        confidence: 1,
        beatIndex: 8,
        phase: 0.5,
      }),
      DEFAULT_SCHEDULER_SETTINGS,
      1000,
    );
    const plan = buildBeatLockedPlaybackPlan(
      { durationSeconds: 8 },
      frame,
      0.2,
      DEFAULT_SCHEDULER_SETTINGS,
    );

    expect(plan).not.toBeNull();
    expect(plan?.targetBeats).toBe(16);
    expect(plan?.targetTimeSeconds).toBe(4.25);
    expect(plan?.shouldSeek).toBe(true);
  });

  it("soft-corrects small beat-lock drift without hard seeking", () => {
    const frame = buildVisualSyncFrame(
      createInitialBeatClockState({
        bpm: 120,
        confidence: 1,
        beatIndex: 16,
        phase: 0.25,
      }),
      DEFAULT_SCHEDULER_SETTINGS,
      1000,
    );
    const plan = buildBeatLockedPlaybackPlan(
      { durationSeconds: 8 },
      frame,
      0.04,
      DEFAULT_SCHEDULER_SETTINGS,
    );

    expect(plan?.shouldSeek).toBe(false);
    expect(plan?.correctedPlaybackRate).toBeGreaterThan(
      plan?.playbackRate ?? 0,
    );
  });

  it("clamps flash output when anti-strobe is enabled", () => {
    const settings = {
      ...DEFAULT_SCHEDULER_SETTINGS,
      effectIntensity: 1,
      sensitivity: 1,
      antiStrobe: true,
    };
    const frame = buildVisualSyncFrame(
      createInitialBeatClockState({
        bpm: 128,
        confidence: 1,
        beatIndex: 16,
        phase: 0,
        energy: 1,
        bands: { low: 1, mid: 1, high: 1 },
        onset: true,
      }),
      settings,
      2000,
    );

    expect(frame.mode).toBe("locked");
    expect(frame.uniforms.flash).toBeLessThanOrEqual(0.26);
    expect(frame.uniforms.saturation).toBeLessThan(1.6);
  });

  it("computes next beat boundary and beat-length crossfade duration", () => {
    expect(nextSwitchBeat(0, 4)).toBe(4);
    expect(nextSwitchBeat(4, 4)).toBe(8);
    expect(nextSwitchBeat(70, 48, 66)).toBe(114);
    expect(nextSwitchBeat(55, 128, 219)).toBe(128);
    expect(computeCrossfadeMs(120, 1)).toBe(500);
    expect(computeCrossfadeMs(null, 1)).toBe(1800);
  });

  it("switches on beat-aligned loop boundaries within the loop limit", () => {
    const settings = {
      ...DEFAULT_SCHEDULER_SETTINGS,
      intervalBeats: 128 as const,
      maxClipLoops: 3,
    };

    expect(
      switchIntervalBeatsForClip({ durationSeconds: 10 }, 120, settings),
    ).toBe(72);
    expect(
      switchIntervalBeatsForClip({ durationSeconds: 40 }, 124, settings),
    ).toBe(96);
    expect(
      switchIntervalBeatsForClip({ durationSeconds: 90 }, 120, settings),
    ).toBe(128);
  });

  it("sanitizes scheduler settings from untrusted UI or IPC payloads", () => {
    const settings = sanitizeSchedulerSettings({
      intervalBeats: 999 as never,
      minConfidence: 4,
      minPlaybackRate: -10,
      maxPlaybackRate: 9,
      maxClipLoops: 99,
      effectIntensity: 2,
      sensitivity: Number.NaN,
      shuffle: true,
    });

    expect(settings.intervalBeats).toBe(128);
    expect(settings.minConfidence).toBe(1);
    expect(settings.minPlaybackRate).toBe(0.5);
    expect(settings.maxPlaybackRate).toBe(1.5);
    expect(settings.maxClipLoops).toBe(12);
    expect(settings.effectIntensity).toBe(1);
    expect(settings.sensitivity).toBe(0);
    expect(settings.shuffle).toBe(true);
  });
});
