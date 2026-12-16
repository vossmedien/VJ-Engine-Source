import { describe, expect, it } from "vitest";
import { createInitialVisualSyncState } from "./scheduler";
import {
  computeSchedulerCountdown,
  computeStableSchedulerCountdown,
  formatCountdownTime,
  schedulerCountdownState,
} from "./schedulerCountdown";

describe("scheduler countdown", () => {
  it("computes remaining beats, seconds, and interval progress", () => {
    const visual = createInitialVisualSyncState({
      frame: {
        atMs: 1000,
        mode: "locked",
        bpm: 120,
        beatIndex: 96,
        phase: 0,
        confidence: 0.95,
        uniforms: {
          low: 0,
          mid: 0,
          high: 0,
          energy: 0,
          pulse: 0,
          flash: 0,
          bloom: 0,
          contrast: 1,
          saturation: 1,
          hueRotateDeg: 0,
        },
      },
      nextSwitchBeat: 128,
      status: "locked",
    });
    const countdown = computeSchedulerCountdown(visual);

    expect(countdown).toEqual({
      beatsRemaining: 32,
      secondsRemaining: 16,
      progress: 0.75,
    });
  });

  it("waits while the scheduler is enabled but not locked", () => {
    const visual = createInitialVisualSyncState({
      frame: {
        ...createInitialVisualSyncState().frame,
        bpm: 128,
        beatIndex: 80,
        mode: "fallback",
      },
      nextSwitchBeat: 128,
      status: "fallback",
    });

    expect(computeSchedulerCountdown(visual)).toBeNull();
    expect(schedulerCountdownState(visual)).toBe("waiting");
  });

  it("marks the countdown as paused only when autoplay is disabled", () => {
    const visual = createInitialVisualSyncState({
      settings: { ...createInitialVisualSyncState().settings, enabled: false },
    });

    expect(computeSchedulerCountdown(visual)).toBeNull();
    expect(schedulerCountdownState(visual)).toBe("manual-paused");
  });

  it("formats longer countdowns as minutes and seconds", () => {
    expect(formatCountdownTime(9)).toBe("9s");
    expect(formatCountdownTime(125)).toBe("2:05");
  });

  it("does not let BPM glitches inflate the visible remaining time", () => {
    const visual = createInitialVisualSyncState({
      frame: {
        ...createInitialVisualSyncState().frame,
        atMs: 1000,
        bpm: 150,
        beatIndex: 96,
        mode: "locked",
      },
      lastSwitchBeat: 64,
      nextSwitchBeat: 128,
      status: "locked",
    });
    const first = computeStableSchedulerCountdown(visual, null);
    const glitched = computeStableSchedulerCountdown(
      {
        ...visual,
        frame: {
          ...visual.frame,
          atMs: 1300,
          bpm: 20,
          beatIndex: 97,
        },
      },
      first,
    );

    expect(first?.secondsRemaining).toBe(13);
    expect(glitched?.secondsRemaining).toBe(13);
    expect(glitched?.beatsRemaining).toBeLessThanOrEqual(
      first?.beatsRemaining ?? 0,
    );
  });

  it("does not treat a next beat recalculation as a new visible window", () => {
    const visual = createInitialVisualSyncState({
      frame: {
        ...createInitialVisualSyncState().frame,
        atMs: 1000,
        bpm: 140,
        beatIndex: 120,
        mode: "locked",
      },
      lastSwitchBeat: 64,
      nextSwitchBeat: 144,
      status: "locked",
    });
    const first = computeStableSchedulerCountdown(visual, null);
    const recalculated = computeStableSchedulerCountdown(
      {
        ...visual,
        frame: {
          ...visual.frame,
          atMs: 1300,
          bpm: 138,
          beatIndex: 121,
        },
        nextSwitchBeat: 384,
      },
      first,
    );

    expect(first?.secondsRemaining).toBe(10);
    expect(recalculated?.secondsRemaining).toBe(10);
    expect(recalculated?.beatsRemaining).toBeLessThanOrEqual(
      first?.beatsRemaining ?? 0,
    );
  });

  it("keeps clip-scoped countdowns stable across stale beat resets", () => {
    const visual = createInitialVisualSyncState({
      frame: {
        ...createInitialVisualSyncState().frame,
        atMs: 1000,
        bpm: 132,
        beatIndex: 120,
        mode: "locked",
      },
      lastSwitchBeat: 96,
      nextSwitchBeat: 144,
      status: "locked",
    });
    const first = computeStableSchedulerCountdown(visual, null, "clip-a");
    const recalculated = computeStableSchedulerCountdown(
      {
        ...visual,
        frame: {
          ...visual.frame,
          atMs: 2100,
          bpm: 124,
          beatIndex: 121,
        },
        lastSwitchBeat: null,
        nextSwitchBeat: 384,
      },
      first,
      "clip-a",
    );

    expect(first?.secondsRemaining).toBe(11);
    expect(recalculated?.secondsRemaining).toBe(10);
    expect(recalculated?.beatsRemaining).toBeLessThanOrEqual(24);
  });

  it("caps an inflated fresh countdown to the configured interval", () => {
    const visual = createInitialVisualSyncState({
      frame: {
        ...createInitialVisualSyncState().frame,
        atMs: 1000,
        bpm: 132,
        beatIndex: 120,
        mode: "locked",
      },
      lastSwitchBeat: 96,
      nextSwitchBeat: 144,
      status: "locked",
    });
    const first = computeStableSchedulerCountdown(visual, null, "clip-a");
    const nextClip = computeStableSchedulerCountdown(
      {
        ...visual,
        frame: {
          ...visual.frame,
          atMs: 2200,
          bpm: 124,
          beatIndex: 121,
        },
        lastSwitchBeat: 121,
        nextSwitchBeat: 384,
        switchCount: 1,
      },
      first,
      "clip-b",
    );

    expect(first?.secondsRemaining).toBe(11);
    expect(nextClip?.secondsRemaining).toBe(62);
    expect(nextClip?.beatsRemaining).toBe(128);
  });

  it("resets stable countdowns for a new switch window", () => {
    const visual = createInitialVisualSyncState({
      frame: {
        ...createInitialVisualSyncState().frame,
        atMs: 1000,
        bpm: 150,
        beatIndex: 120,
        mode: "locked",
      },
      lastSwitchBeat: 64,
      nextSwitchBeat: 128,
      status: "locked",
    });
    const first = computeStableSchedulerCountdown(visual, null);
    const reset = computeStableSchedulerCountdown(
      {
        ...visual,
        frame: {
          ...visual.frame,
          atMs: 1500,
          bpm: 120,
          beatIndex: 130,
        },
        lastSwitchBeat: 130,
        nextSwitchBeat: 258,
      },
      first,
    );

    expect(first?.secondsRemaining).toBe(3);
    expect(reset?.secondsRemaining).toBe(64);
    expect(reset?.beatsRemaining).toBe(128);
  });
});
