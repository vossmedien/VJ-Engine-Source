import { describe, expect, it, vi } from "vitest";
import {
  createInitialPlayerState,
  type MediaClip,
  reducePlayerState,
} from "./player";

describe("player scheduler fairness", () => {
  it("prefers fresh context matches before generic shuffle clips", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.1);
    const contextualClips: MediaClip[] = [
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
      ...[1, 2, 3, 4].map((index) => ({
        assetId: `asset-match-${index}`,
        contextText: "dark techno warehouse 128 BPM",
        durationSeconds: 8,
        id: `match-${index}`,
        qualityScore: 1 - index * 0.05,
        source: "provider" as const,
        src: `/match-${index}.mp4`,
        title: `Dark Techno Match ${index}`,
      })),
    ];
    let state = reducePlayerState(
      reducePlayerState(createInitialPlayerState(contextualClips), {
        type: "set-track-context",
        context: {
          bpm: 128,
          genre: "Dark Techno",
          id: "context-one",
          searchTerm: "dark techno warehouse",
          title: "Warehouse",
        },
      }),
      {
        type: "set-scheduler-settings",
        settings: { shuffle: true },
      },
    );

    try {
      state = reducePlayerState(state, schedulerSwitchCommand(16));
      expect(state.selectedClipId).toBe("match-1");

      state = reducePlayerState(state, schedulerSwitchCommand(32));
      expect(state.selectedClipId).toBe("match-2");
      expect(state.playbackHistory.recentClipIds.slice(0, 2)).toEqual([
        "match-2",
        "match-1",
      ]);
    } finally {
      random.mockRestore();
    }
  });
});

function schedulerSwitchCommand(beatIndex: number) {
  return {
    type: "scheduler-switch" as const,
    beatIndex,
    crossfadeMs: 484,
    frame: {
      atMs: 1000,
      mode: "locked" as const,
      bpm: 124,
      beatIndex,
      phase: 0,
      confidence: 0.95,
      uniforms: {
        low: 0.6,
        mid: 0.4,
        high: 0.2,
        energy: 0.5,
        pulse: 0.7,
        flash: 0.08,
        bloom: 0.3,
        contrast: 1.05,
        saturation: 1.1,
        hueRotateDeg: 12,
      },
    },
    nextSwitchBeat: beatIndex + 16,
    playbackRates: { A: 1, B: 1 },
    reason: "test",
  };
}
