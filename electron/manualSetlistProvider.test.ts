import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ManualSetlistProvider,
  parseSetlistText,
} from "./manualSetlistProvider";

let runtimeRoot = "";

describe("ManualSetlistProvider", () => {
  beforeEach(() => {
    runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-setlist-"));
  });

  afterEach(() => {
    fs.rmSync(runtimeRoot, { force: true, recursive: true });
  });

  it("parses manual tracks with BPM and genre fields", () => {
    const tracks = parseSetlistText(
      [
        "DJ One - Warehouse Loop (128 BPM)",
        "Manual Title | DJ Two | Dark Techno | 132 BPM",
        "# comment",
      ].join("\n"),
    );

    expect(tracks).toHaveLength(2);
    expect(tracks[0]).toMatchObject({
      artists: ["DJ One"],
      bpm: 128,
      providerId: "manual-setlist",
      title: "Warehouse Loop",
    });
    expect(tracks[1]).toMatchObject({
      artists: ["DJ Two"],
      genre: "Dark Techno",
      title: "Manual Title",
    });
  });

  it("parses safe lyrics summaries without storing full lyrics", () => {
    const omittedRawTail = "FULL_LYRICS_TAIL_SHOULD_NOT_PERSIST";
    const tracks = parseSetlistText(
      [
        [
          "Manual Title",
          "DJ Two",
          "Dark Techno",
          "132 BPM",
          `Lyrics summary: tense build-up and euphoric release ${"safe mood ".repeat(
            80,
          )}${omittedRawTail}`,
        ].join(" | "),
      ].join("\n"),
    );

    expect(tracks[0]).toMatchObject({
      contextSource: "lyrics-summary",
      title: "Manual Title",
    });
    expect(tracks[0]?.lyricsSummary).toContain("tense build-up");
    expect(tracks[0]?.lyricsSummary?.length).toBeLessThanOrEqual(520);
    expect(tracks[0]?.lyricsSummary).not.toContain(omittedRawTail);
    expect(tracks[0]?.sourceText).toContain("Lyrics summary:");
    expect(tracks[0]?.sourceText).not.toContain(omittedRawTail);
  });

  it("keeps legacy Lyrics labels compatible as summaries", () => {
    const tracks = parseSetlistText(
      "Legacy Track | DJ Two | Dark Techno | 132 BPM | Lyrics: tense build-up",
    );

    expect(tracks[0]).toMatchObject({
      contextSource: "lyrics-summary",
      lyricsSummary: "tense build-up",
      sourceText:
        "Legacy Track | DJ Two | Dark Techno | 132 BPM | Lyrics summary: tense build-up",
    });
  });

  it("parses safe web metadata summaries as context", () => {
    const tracks = parseSetlistText(
      [
        [
          "Web Title",
          "DJ Three",
          "Industrial Techno",
          "130 BPM",
          "Web: press text suggests a cold warehouse crowd",
        ].join(" | "),
      ].join("\n"),
    );

    expect(tracks[0]).toMatchObject({
      contextSource: "web-summary",
      lyricsSummary: "press text suggests a cold warehouse crowd",
      title: "Web Title",
    });
  });

  it("stores a private deduplicated setlist", () => {
    const provider = new ManualSetlistProvider(runtimeRoot);
    const result = provider.importText({
      text: ["DJ One - Track One", "DJ One - Track One"].join("\n"),
    });

    if (!result.ok) {
      throw new Error(result.error);
    }

    const setlistPath = path.join(runtimeRoot, "manual-setlist.json");
    expect(result.imported).toBe(1);
    expect(fs.statSync(setlistPath).mode & 0o777).toBe(0o600);
    expect(provider.status().activeIndex).toBe(0);
    expect(provider.status().tracks[0]?.title).toBe("Track One");
  });

  it("persists the active setlist track by index and direction", () => {
    const provider = new ManualSetlistProvider(runtimeRoot);
    const result = provider.importText({
      text: [
        "DJ One - Track One",
        "DJ Two - Track Two",
        "DJ Three - Track Three",
      ].join("\n"),
    });

    if (!result.ok) {
      throw new Error(result.error);
    }

    expect(provider.setActiveTrack({ index: 1 })).toMatchObject({
      ok: true,
      status: {
        activeIndex: 1,
        activeTrack: { title: "Track Two" },
      },
    });
    expect(provider.setActiveTrack({ direction: "next" })).toMatchObject({
      ok: true,
      status: {
        activeIndex: 2,
        activeTrack: { title: "Track Three" },
      },
    });
    expect(provider.setActiveTrack({ direction: "previous" })).toMatchObject({
      ok: true,
      status: {
        activeIndex: 1,
        activeTrack: { title: "Track Two" },
      },
    });
  });

  it("rejects unknown active setlist targets", () => {
    const provider = new ManualSetlistProvider(runtimeRoot);
    const result = provider.importText({ text: "DJ One - Track One" });

    if (!result.ok) {
      throw new Error(result.error);
    }

    expect(provider.setActiveTrack({ index: 20 })).toEqual({
      ok: false,
      error: "setlist_track_not_found",
    });
  });
});
