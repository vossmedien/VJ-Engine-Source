import { describe, expect, it } from "vitest";
import type { MediaClip } from "../lib/player";
import {
  clipPlaybackStartSeconds,
  clipPlaybackTiming,
  syncVideoPlaybackRate,
} from "./VideoStagePlayback";

describe("VideoStage playback helpers", () => {
  it("uses configured segment boundaries within the media duration", () => {
    expect(
      clipPlaybackTiming(
        clip({
          durationSeconds: 12,
          segmentEndSeconds: 18,
          segmentStartSeconds: 8,
        }),
        20,
      ),
    ).toEqual({
      durationSeconds: 10,
      endSeconds: 18,
      startSeconds: 8,
    });
  });

  it("clamps the segment to the intrinsic media duration", () => {
    expect(
      clipPlaybackTiming(
        clip({
          durationSeconds: 12,
          segmentEndSeconds: 24,
          segmentStartSeconds: 8,
        }),
        17,
      ),
    ).toEqual({
      durationSeconds: 9,
      endSeconds: 17,
      startSeconds: 8,
    });
  });

  it("normalizes invalid or negative segment starts", () => {
    expect(clipPlaybackStartSeconds(null)).toBe(0);
    expect(clipPlaybackStartSeconds(clip({ segmentStartSeconds: -2 }))).toBe(0);
    expect(
      clipPlaybackStartSeconds(clip({ segmentStartSeconds: Number.NaN })),
    ).toBe(0);
  });

  it("avoids insignificant playback-rate writes", () => {
    const video = { playbackRate: 1 } as HTMLVideoElement;

    syncVideoPlaybackRate(video, 1.01);
    expect(video.playbackRate).toBe(1);

    syncVideoPlaybackRate(video, 1.02);
    expect(video.playbackRate).toBe(1.02);
  });
});

function clip(overrides: Partial<MediaClip> = {}): MediaClip {
  return {
    durationSeconds: 10,
    id: "clip",
    src: "file:///clip.mp4",
    title: "Clip",
    ...overrides,
  } as MediaClip;
}
