import { describe, expect, it } from "vitest";
import { createInitialBeatClockState } from "./beatClock";
import {
  buildTrackBeatFallbackClock,
  createTrackBeatFallbackAnchor,
  needsTrackBeatFallback,
  trackBeatFallbackKey,
} from "./trackBeatFallback";

describe("trackBeatFallback", () => {
  it("builds a scheduler clock from active track BPM when audio is silent", () => {
    const beatClock = createInitialBeatClockState({
      mode: "system",
      status: "running",
      message: "System audio capture has no signal.",
    });
    const context = {
      bpm: 120,
      id: "track-one",
      title: "Track One",
    };
    const fallback = buildTrackBeatFallbackClock({
      anchor: createTrackBeatFallbackAnchor({
        beatClock,
        context,
        key: "track-one",
        startedAtMs: 1000,
      }),
      atMs: 3000,
      beatClock,
      context,
    });

    expect(fallback?.bpm).toBe(120);
    expect(fallback?.beatIndex).toBe(4);
    expect(fallback?.confidence).toBeGreaterThan(0.58);
    expect(fallback?.message).toContain("Track BPM fallback");
  });

  it("projects live playback progress while the track is playing", () => {
    const beatClock = createInitialBeatClockState({
      mode: "system",
      status: "running",
    });
    const context = {
      bpm: 60,
      id: "track-two",
      isPlaying: true,
      progressMs: 4500,
    };
    const fallback = buildTrackBeatFallbackClock({
      anchor: createTrackBeatFallbackAnchor({
        beatClock,
        context,
        key: "track-two",
        startedAtMs: 1000,
      }),
      atMs: 3000,
      beatClock,
      context,
    });

    expect(fallback?.beatIndex).toBe(2);
    expect(fallback?.phase).toBe(0.5);
  });

  it("does not jump to an absolute track beat when context arrives late", () => {
    const beatClock = createInitialBeatClockState({
      beatIndex: 988,
      bpm: 130,
      confidence: 0.62,
      mode: "system",
      status: "running",
    });
    const context = {
      bpm: 130,
      id: "spotify-track",
      isPlaying: true,
      progressMs: 1282 * (60000 / 130),
    };
    const anchor = createTrackBeatFallbackAnchor({
      beatClock,
      context,
      key: "spotify-track",
      startedAtMs: 1000,
    });
    const fallback = buildTrackBeatFallbackClock({
      anchor,
      atMs: 2500,
      beatClock: {
        ...beatClock,
        bands: { high: 0, low: 0, mid: 0 },
        energy: 0,
      },
      context,
      force: true,
    });

    expect(fallback?.beatIndex).toBeLessThan(993);
    expect(fallback?.beatIndex).toBeGreaterThanOrEqual(988);
  });

  it("does not replace an already usable live clock", () => {
    const beatClock = createInitialBeatClockState({
      bpm: 124,
      confidence: 0.82,
      energy: 0.2,
    });

    expect(needsTrackBeatFallback(beatClock)).toBe(false);
    expect(
      buildTrackBeatFallbackClock({
        anchor: createTrackBeatFallbackAnchor({
          beatClock,
          context: { bpm: 130, id: "track" },
          key: "track",
          startedAtMs: 0,
        }),
        atMs: 1000,
        beatClock,
        context: { bpm: 130, id: "track" },
      }),
    ).toBeNull();
  });

  it("requires a usable BPM and stable key", () => {
    expect(trackBeatFallbackKey({ bpm: 130, trackId: "spotify:one" })).toBe(
      "spotify:one",
    );
    expect(trackBeatFallbackKey({ bpm: 0, title: "No Tempo" })).toBe("");
  });
});
