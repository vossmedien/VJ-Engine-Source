import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { songContextPreviewItems } from "./songContextPreview";

describe("songContextPreviewItems", () => {
  it("adds a bounded song context preview item for enabled summaries", () => {
    const items = songContextPreviewItems(de, {
      enabled: true,
      summary: "  euphorischer Refrain über eine Rückkehr in den Club  ",
    });

    expect(items).toEqual([
      {
        label: de.operations.promptPreviewSongContext,
        value: "euphorischer Refrain über eine Rückkehr in den Club",
      },
    ]);
  });

  it("hides disabled or empty song context", () => {
    expect(
      songContextPreviewItems(de, {
        enabled: false,
        summary: "melancholische Vocals",
      }),
    ).toEqual([]);
    expect(
      songContextPreviewItems(de, { enabled: true, summary: " " }),
    ).toEqual([]);
  });

  it("adds track metadata to the song context preview", () => {
    const items = songContextPreviewItems(de, {
      artist: "DJ Beispiel",
      enabled: true,
      genre: "Techno",
      source: "track",
      summary: "dunkler Club, kurze Euphorie",
      title: "Nachtfahrt",
    });

    expect(items).toEqual([
      {
        label: de.operations.promptPreviewSongContext,
        value:
          "Nachtfahrt / DJ Beispiel / Techno | dunkler Club, kurze Euphorie",
      },
    ]);
  });

  it("labels manual lyrics summaries explicitly", () => {
    const items = songContextPreviewItems(de, {
      enabled: true,
      source: "lyrics",
      summary: "dunkle Strophen, später helle Euphorie",
    });

    expect(items).toEqual([
      {
        label: de.operations.promptPreviewSongContext,
        value:
          `${de.operations.aiSongContextSourceLyrics} | ` +
          "dunkle Strophen, später helle Euphorie",
      },
    ]);
  });

  it("labels live track lyrics summaries explicitly", () => {
    const items = songContextPreviewItems(de, {
      enabled: true,
      source: "live",
      summary: "treibender Aufbau, kurze Euphorie, dunkler Drop",
    });

    expect(items).toEqual([
      {
        label: de.operations.promptPreviewSongContext,
        value:
          `${de.operations.aiSongContextSourceLive} | ` +
          "treibender Aufbau, kurze Euphorie, dunkler Drop",
      },
    ]);
  });
});
