import { describe, expect, it } from "vitest";
import { libraryClipContextMetadata } from "./libraryContextMetadata";

describe("libraryClipContextMetadata", () => {
  it("extracts safe track context from AI provider metadata", () => {
    const metadata = {
      provider: {
        metadata: {
          preset_label: "Club",
          title: "AI Club - Track One",
          track_context: {
            artist: "DJ Test",
            bpm: 128.4,
            contextSummary: "industrial crowd movement and bright release",
            genre: "Dark Techno",
            lyricsSummary: "euphoric night-drive mood",
            trackId: "spotify:track:one",
            title: "Track One",
          },
          track_id: "spotify:track:one",
          track_ids: ["spotify:track:one", "spotify:track:two"],
        },
      },
    };

    const context = libraryClipContextMetadata(JSON.stringify(metadata));

    expect(context.bpm).toBe(128);
    expect(context.contextText).toContain("Dark Techno");
    expect(context.contextText).toContain("industrial crowd movement");
    expect(context.contextText).toContain("euphoric night-drive mood");
    expect(context).not.toHaveProperty("trackIds");
    expect(context).not.toHaveProperty("trackLabels");
  });

  it("ignores invalid metadata", () => {
    expect(libraryClipContextMetadata("{bad")).toEqual({});
  });

  it("does not turn provider metadata into a track assignment", () => {
    const context = libraryClipContextMetadata(
      JSON.stringify({
        provider: {
          metadata: {
            contextSummary: "fallback library link",
            title: "Private party footage",
            track_id: "spotify:track:fallback",
          },
        },
      }),
    );

    expect(context).not.toHaveProperty("trackIds");
    expect(context).not.toHaveProperty("trackLabels");
  });
});
