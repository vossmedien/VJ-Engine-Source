import { describe, expect, it } from "vitest";
import {
  createPlaybackHistory,
  recordPlaybackHistory,
} from "./playbackHistory";

describe("playback history", () => {
  it("retains large playlist sessions before allowing shuffle reuse", () => {
    const state = Array.from({ length: 140 }, (_, index) => ({
      assetId: `asset-${index}`,
      id: `clip-${index}`,
    })).reduce((current, clip) => recordPlaybackHistory(current, clip), {
      playbackHistory: createPlaybackHistory(),
    });

    expect(state.playbackHistory.recentClipIds).toHaveLength(140);
    expect(state.playbackHistory.recentClipIds.at(0)).toBe("clip-139");
    expect(state.playbackHistory.recentClipIds).toContain("clip-0");
  });
});
