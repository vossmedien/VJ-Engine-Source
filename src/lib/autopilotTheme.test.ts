import { describe, expect, it } from "vitest";
import {
  buildAutopilotAiNotes,
  buildAutopilotAiNoteRequests,
  buildAutopilotNote,
  buildAutopilotSearchStyle,
  cleanAutopilotThemes,
  MAX_AUTOPILOT_THEMES,
} from "./autopilotTheme";

describe("autopilot theme helpers", () => {
  it("builds one search profile from style and motifs", () => {
    const searchStyle = buildAutopilotSearchStyle(" techno crowd ", [
      " yellow plush toy ",
      "",
      "red balloon",
    ]);

    expect(searchStyle).toBe("techno crowd, yellow plush toy, red balloon");
  });

  it("adds song mood to discovery search profiles", () => {
    const searchStyle = buildAutopilotSearchStyle(
      "techno crowd",
      ["yellow plush toy"],
      {
        enabled: true,
        summary: "euphoric chorus about sunrise after a dark club night",
      },
    );

    expect(searchStyle).toContain("yellow plush toy");
    expect(searchStyle).toContain("song mood euphoric chorus");
  });

  it("keeps generated prompts bounded", () => {
    const motifs = Array.from(
      { length: MAX_AUTOPILOT_THEMES + 3 },
      (_, index) => `motif ${index + 1}`,
    );

    expect(cleanAutopilotThemes(motifs)).toHaveLength(MAX_AUTOPILOT_THEMES);
  });

  it("formats AI note context without empty sections", () => {
    expect(buildAutopilotNote("club", ["crowd"], "")).toBe(
      "Main theme: club. Specific motifs: crowd",
    );
  });

  it("builds one AI note per motif for varied generation", () => {
    expect(
      buildAutopilotAiNotes("club", ["red balloon", "yellow plush toy"]),
    ).toEqual([
      "Main theme: club. Specific motif: red balloon",
      "Main theme: club. Specific motif: yellow plush toy",
    ]);
  });

  it("keeps an AI note when no specific motif is configured", () => {
    expect(buildAutopilotAiNotes("warehouse", [], "sweaty crowd")).toEqual([
      "Main theme: warehouse. sweaty crowd",
    ]);
  });

  it("attaches reference image ids per motif note", () => {
    expect(
      buildAutopilotAiNoteRequests(
        "club",
        ["red balloon", "friend in crowd"],
        [["airef_balloon"], ["airef_friend", "airef_friend"]],
      ),
    ).toEqual([
      {
        note: "Main theme: club. Specific motif: red balloon",
        referenceImageIds: ["airef_balloon"],
      },
      {
        note: "Main theme: club. Specific motif: friend in crowd",
        referenceImageIds: ["airef_friend"],
      },
    ]);
  });
});
