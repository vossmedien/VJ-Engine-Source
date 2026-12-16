import { describe, expect, it } from "vitest";
import { computeAutopilotSetProgress } from "./autopilotSetProgress";
import type { MediaClip } from "./player";

describe("autopilot set progress", () => {
  it("counts provider clips and ignores demo or diagnostic clips", () => {
    const progress = computeAutopilotSetProgress({
      libraryClips: [
        fakeClip("ready-1", "provider"),
        fakeClip("ready-2", "provider"),
        fakeClip("demo-1", "local-demo"),
      ],
      playlistClips: [
        fakeClip("ready-1", "provider"),
        fakeClip("diagnostic-1", "diagnostic"),
      ],
      targetCount: 4,
      targetDurationMinutes: 5,
    });

    expect(progress.libraryReadyCount).toBe(2);
    expect(progress.libraryDurationSeconds).toBe(90);
    expect(progress.missingCount).toBe(3);
    expect(progress.missingDurationSeconds).toBe(255);
    expect(progress.playlistDurationSeconds).toBe(45);
    expect(progress.playlistQueuedCount).toBe(1);
    expect(progress.targetDurationSeconds).toBe(300);
    expect(progress.waitingCount).toBe(1);
    expect(progress.libraryProgress).toBe(0.3);
    expect(progress.playlistProgress).toBe(0.15);
  });

  it("keeps duration coverage separate from clip count", () => {
    const progress = computeAutopilotSetProgress({
      libraryClips: [],
      playlistClips: Array.from({ length: 13 }, (_, index) =>
        fakeClip(`short-${index}`, "provider", 8),
      ),
      targetCount: 160,
      targetDurationMinutes: 120,
    });

    expect(progress.playlistQueuedCount).toBe(13);
    expect(progress.playlistDurationSeconds).toBe(312);
    expect(progress.missingCount).toBe(147);
    expect(progress.missingDurationSeconds).toBe(6888);
    expect(progress.playlistProgress).toBeCloseTo(312 / 7200);
  });

  it("clears the missing clip count once runtime coverage is reached", () => {
    const progress = computeAutopilotSetProgress({
      libraryClips: [],
      playlistClips: [
        fakeClip("long-1", "provider", 90),
        fakeClip("long-2", "provider", 90),
      ],
      targetCount: 160,
      targetDurationMinutes: 1.5,
    });

    expect(progress.playlistDurationSeconds).toBe(90);
    expect(progress.missingCount).toBe(0);
    expect(progress.missingDurationSeconds).toBe(0);
    expect(progress.playlistProgress).toBe(1);
  });
});

function fakeClip(
  id: string,
  source: MediaClip["source"],
  durationSeconds = 120,
): MediaClip {
  return {
    durationSeconds,
    id,
    providerId: source === "provider" ? "youtube" : undefined,
    source,
    src: `/cache/${id}.mp4`,
    title: id,
  };
}
