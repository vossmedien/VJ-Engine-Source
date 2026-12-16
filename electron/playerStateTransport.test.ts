import { describe, expect, it, vi } from "vitest";
import { createInitialPlayerState, reducePlayerState } from "./playerState";
import {
  applyPlayerStateDelta,
  applyPlayerStateFastPatch,
  createPlayerStateSnapshotEnvelope,
  createPlayerStateFastPatch,
  isFastPlayerStateCommand,
  resolvePlayerStateSnapshot,
  runPlayerStateResync,
} from "./playerStateTransport";

describe("player state transport", () => {
  it("encodes scheduler-only visual changes as a reconstructable patch", () => {
    const initial = createInitialPlayerState([]);
    const next = reducePlayerState(initial, schedulerFrame(12));
    const patch = createPlayerStateFastPatch(initial, next);

    expect(patch).not.toBeNull();
    expect(applyPlayerStateFastPatch(initial, patch!)).toEqual(next);
  });

  it("falls back to a full snapshot when a slow field changed", () => {
    const initial = createInitialPlayerState([]);
    const next = reducePlayerState(initial, {
      type: "set-playing",
      playing: false,
    });

    expect(createPlayerStateFastPatch(initial, next)).toBeNull();
  });

  it("classifies only scheduler frames as fast state", () => {
    expect(isFastPlayerStateCommand(schedulerFrame(1))).toBe(true);
    expect(isFastPlayerStateCommand({ type: "next" })).toBe(false);
    expect(
      isFastPlayerStateCommand({
        ...schedulerFrame(2),
        type: "scheduler-switch",
        beatIndex: 2,
        nextSwitchBeat: 6,
        reason: "test",
      }),
    ).toBe(false);
  });

  it("applies only an in-order delta", () => {
    const initial = createInitialPlayerState([]);
    const next = reducePlayerState(initial, schedulerFrame(12));
    const patch = createPlayerStateFastPatch(initial, next)!;

    expect(
      applyPlayerStateDelta(initial, 7, {
        baseRevision: 7,
        patch,
        protocolVersion: 1,
        revision: 8,
      }),
    ).toEqual({ state: next, revision: 8 });
    expect(
      applyPlayerStateDelta(initial, 6, {
        baseRevision: 7,
        patch,
        protocolVersion: 1,
        revision: 8,
      }),
    ).toBeNull();
  });

  it("creates an atomic state and revision snapshot", () => {
    const state = createInitialPlayerState([]);
    expect(createPlayerStateSnapshotEnvelope(state, 9)).toEqual({
      protocolVersion: 1,
      revision: 9,
      state,
    });
  });

  it("does not let a delayed snapshot roll back a newer cached revision", () => {
    const revisionFour = createInitialPlayerState([]);
    const revisionFive = reducePlayerState(revisionFour, {
      type: "set-playing",
      playing: false,
    });

    expect(
      resolvePlayerStateSnapshot(
        revisionFive,
        5,
        createPlayerStateSnapshotEnvelope(revisionFour, 4),
      ),
    ).toEqual({
      applied: false,
      revision: 5,
      state: revisionFive,
    });
  });

  it("recovers a lost delta through a newer snapshot", () => {
    const revisionSeven = createInitialPlayerState([]);
    const revisionNine = reducePlayerState(revisionSeven, {
      type: "set-playing",
      playing: false,
    });
    expect(
      applyPlayerStateDelta(revisionSeven, 7, {
        baseRevision: 8,
        patch: { visual: revisionNine.visual },
        protocolVersion: 1,
        revision: 9,
      }),
    ).toBeNull();
    expect(
      resolvePlayerStateSnapshot(
        revisionSeven,
        7,
        createPlayerStateSnapshotEnvelope(revisionNine, 9),
      ),
    ).toEqual({ applied: true, revision: 9, state: revisionNine });
  });

  it("contains resync rejection and does not publish after unsubscribe", async () => {
    const onState = vi.fn();
    await expect(
      runPlayerStateResync({
        isActive: () => true,
        load: async () => {
          throw new Error("ipc unavailable");
        },
        onState,
      }),
    ).resolves.toBe(false);
    expect(onState).not.toHaveBeenCalled();

    await expect(
      runPlayerStateResync({
        isActive: () => false,
        load: async () => createInitialPlayerState([]),
        onState,
      }),
    ).resolves.toBe(false);
    expect(onState).not.toHaveBeenCalled();
  });
});

function schedulerFrame(beatIndex: number) {
  return {
    type: "scheduler-frame" as const,
    crossfadeMs: 500,
    frame: {
      atMs: 1_000,
      beatIndex,
      bpm: 120,
      confidence: 1,
      mode: "locked" as const,
      phase: 0.5,
      uniforms: {
        bloom: 0,
        contrast: 1,
        energy: 0.5,
        flash: 0,
        high: 0.2,
        hueRotateDeg: 0,
        low: 0.3,
        mid: 0.4,
        pulse: 0.5,
        saturation: 1,
      },
    },
    message: "test",
    nextSwitchBeat: beatIndex + 4,
    playbackRates: { A: 1, B: 1 },
  };
}
