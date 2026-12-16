import { describe, expect, it, vi } from "vitest";
import {
  createInitialPlayerState,
  type MediaClip,
  reducePlayerState,
} from "./player";

function numberedClips(count: number): MediaClip[] {
  return Array.from({ length: count }, (_, index) => ({
    assetId: `asset-${index}`,
    durationSeconds: 6,
    id: `clip-${index}`,
    source: "provider" as const,
    src: `/clip-${index}.mp4`,
    title: `Clip ${index}`,
  }));
}

describe("player shuffle selection", () => {
  it("falls back to the least recently played clip when history is full", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    const playlist = numberedClips(6);
    const shuffled = reducePlayerState(
      {
        ...createInitialPlayerState(playlist),
        playbackHistory: {
          recentAssetIds: [
            "asset-3",
            "asset-2",
            "asset-4",
            "asset-5",
            "asset-0",
            "asset-1",
          ],
          recentClipIds: [
            "clip-3",
            "clip-2",
            "clip-4",
            "clip-5",
            "clip-0",
            "clip-1",
          ],
        },
      },
      {
        type: "set-scheduler-settings",
        settings: { shuffle: true },
      },
    );

    try {
      const manualNext = reducePlayerState(shuffled, { type: "next" });
      const schedulerNext = reducePlayerState(
        shuffled,
        schedulerSwitchCommand(),
      );

      expect(manualNext.selectedClipId).toBe("clip-5");
      expect(schedulerNext.selectedClipId).toBe("clip-5");
    } finally {
      random.mockRestore();
    }
  });

  it("keeps long shuffle runs away from recently played clips", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    let state = reducePlayerState(createInitialPlayerState(numberedClips(24)), {
      type: "set-scheduler-settings",
      settings: { shuffle: true },
    });
    const recentWindow: string[] = [];

    try {
      for (let index = 0; index < 18; index += 1) {
        state = reducePlayerState(
          state,
          schedulerSwitchCommand((index + 1) * 16),
        );

        expect(state.selectedClipId).not.toBeNull();
        expect(recentWindow).not.toContain(state.selectedClipId);
        recentWindow.unshift(state.selectedClipId ?? "");
        recentWindow.splice(12);
      }
    } finally {
      random.mockRestore();
    }
  });
});

function schedulerSwitchCommand(beatIndex = 16) {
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
