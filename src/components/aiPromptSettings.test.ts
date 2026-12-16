import { describe, expect, it } from "vitest";
import { buildAiPrompt } from "./aiPromptSettings";

describe("buildAiPrompt", () => {
  it("adds song context as direction without asking for lyric text", () => {
    const prompt = buildAiPrompt({
      basePrompt: "Crowd with a yellow plush toy",
      beatClockState: {
        mode: "system",
        status: "running",
        bpm: 132,
        confidence: 0.8,
        phase: 0,
        beatIndex: 4,
        lastBeatAtMs: 1000,
        locked: false,
        lockBpm: null,
        tapBpm: null,
        visualOffsetMs: 0,
        energy: 0.7,
        bands: { low: 0.8, mid: 0.5, high: 0.4 },
        onset: true,
        message: "",
      },
      camera: "handheld",
      includeLiveContext: true,
      lighting: "club",
      songContext: {
        enabled: true,
        summary: "melancholic vocals about returning to the dancefloor",
      },
      style: "photoreal",
    });

    expect(prompt).toContain("Song/Lyrics context");
    expect(prompt).toContain("Summary:");
    expect(prompt).toContain("melancholic vocals");
    expect(prompt).toContain("Do not quote lyrics");
    expect(prompt).toContain("visible dancer accents");
    expect(prompt).toContain("near 132 BPM");
    expect(prompt).toContain("quick soft crossfade");
  });
});
