import { describe, expect, it } from "vitest";
import {
  createInitialPlayerState,
  type MediaClip,
  reducePlayerState,
} from "./player";

describe("player track-context scheduler", () => {
  it("keeps recent current-track clips out of immediate reuse", () => {
    const clips: MediaClip[] = [
      {
        durationSeconds: 8,
        id: "opener",
        source: "provider",
        src: "/opener.mp4",
        title: "Opening Clip",
      },
      {
        durationSeconds: 8,
        id: "generic",
        source: "provider",
        src: "/generic.mp4",
        title: "Generic Clip",
      },
      {
        assetId: "asset-linked",
        durationSeconds: 8,
        id: "linked",
        source: "provider",
        src: "/linked.mp4",
        title: "Prepared Current Track Clip",
        trackIds: ["spotify:track:current"],
      },
    ];
    let state = reducePlayerState(createInitialPlayerState(clips), {
      type: "set-track-context",
      context: {
        id: "context-current",
        title: "Current Track",
        trackId: "spotify:track:current",
      },
    });

    state = reducePlayerState(state, schedulerSwitchCommand(16));
    expect(state.selectedClipId).toBe("linked");

    state = reducePlayerState(state, { type: "play-clip", clipId: "generic" });
    state = reducePlayerState(state, { type: "play-clip", clipId: "opener" });
    state = reducePlayerState(state, schedulerSwitchCommand(32));

    expect(state.selectedClipId).toBe("generic");
    expect(state.visual.switchCount).toBe(2);
  });
});

function schedulerSwitchCommand(beatIndex: number) {
  return {
    type: "scheduler-switch" as const,
    beatIndex,
    crossfadeMs: 484,
    frame: {
      atMs: beatIndex * 484,
      mode: "locked" as const,
      bpm: 124,
      beatIndex,
      phase: 0,
      confidence: 0.95,
      uniforms: {
        low: 0.42,
        mid: 0.32,
        high: 0.18,
        energy: 0.5,
        pulse: 0.62,
        flash: 0.06,
        bloom: 0.24,
        contrast: 1.04,
        saturation: 1.09,
        hueRotateDeg: 1.4,
      },
    },
    nextSwitchBeat: beatIndex + 16,
    playbackRates: { A: 1, B: 1 },
    reason: "test switch",
  };
}
