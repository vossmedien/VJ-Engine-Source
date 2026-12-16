import { describe, expect, it } from "vitest";
import {
  buildAiTrackContext,
  songContextPrompt,
  songContextSearchTerm,
} from "./aiSongContext";

describe("aiSongContext", () => {
  it("builds track metadata and lyrics summary for AI jobs", () => {
    const context = buildAiTrackContext({
      bpm: 132.4,
      genre: "fallback genre",
      songContext: {
        artist: "DJ Beispiel",
        enabled: true,
        genre: "Dark Techno",
        source: "track",
        summary: "lyrics describe a crowded underground night",
        title: "Nachtfahrt",
      },
    });

    expect(context).toEqual({
      artist: "DJ Beispiel",
      bpm: 132.4,
      contextSource: "manual-summary",
      genre: "Dark Techno",
      lyricsSummary: "lyrics describe a crowded underground night",
      title: "Nachtfahrt",
    });
  });

  it("uses track context in prompts and provider search terms", () => {
    const songContext = {
      artist: "DJ Beispiel",
      enabled: true,
      genre: "House",
      source: "track" as const,
      summary: "euphoric hook about returning to the dancefloor",
      title: "Back Again",
    };

    expect(songContextPrompt(songContext)).toContain("Track: Back Again.");
    expect(songContextPrompt(songContext)).toContain(
      "Track mood summary: euphoric hook",
    );
    expect(songContextPrompt(songContext)).toContain("Do not quote lyrics");
    expect(songContextSearchTerm(songContext)).toContain(
      "song track mood Track: Back Again. Artist: DJ Beispiel.",
    );
  });

  it("marks manual lyrics summaries without quoting full lyrics", () => {
    const songContext = {
      enabled: true,
      source: "lyrics" as const,
      summary: "tense verses about losing control, then a bright release",
    };

    expect(songContextPrompt(songContext)).toContain(
      "Lyrics summary: tense verses",
    );
    expect(songContextPrompt(songContext)).toContain("Do not quote lyrics");
    expect(songContextSearchTerm(songContext)).toContain(
      "song lyrics mood tense verses",
    );
    expect(
      buildAiTrackContext({
        bpm: 128,
        genre: "Techno",
        songContext,
      }),
    ).toEqual({
      bpm: 128,
      contextSource: "lyrics-summary",
      genre: "Techno",
      lyricsSummary: "tense verses about losing control, then a bright release",
    });
  });

  it("marks web metadata summaries for AI jobs and searches", () => {
    const songContext = {
      enabled: true,
      source: "web" as const,
      summary: "press notes describe a cold warehouse crowd",
    };

    expect(songContextPrompt(songContext)).toContain(
      "Web/metadata summary: press notes",
    );
    expect(songContextSearchTerm(songContext)).toContain(
      "web metadata song mood press notes",
    );
    expect(
      buildAiTrackContext({
        bpm: 130,
        genre: "Industrial Techno",
        songContext,
      }),
    ).toEqual({
      bpm: 130,
      contextSource: "web-summary",
      genre: "Industrial Techno",
      lyricsSummary: "press notes describe a cold warehouse crowd",
    });
  });

  it("marks live song context for future automatic summaries", () => {
    const songContext = {
      enabled: true,
      source: "live" as const,
      summary: "lyrics suggest a tense build-up and euphoric release",
    };
    const context = buildAiTrackContext({
      bpm: 128,
      genre: "Techno",
      songContext,
    });

    expect(songContextPrompt(songContext)).toContain(
      "Live song/lyrics summary: lyrics suggest",
    );
    expect(songContextSearchTerm(songContext)).toContain(
      "live track lyrics mood lyrics suggest",
    );
    expect(context).toEqual({
      bpm: 128,
      contextSource: "live",
      genre: "Techno",
      lyricsSummary: "lyrics suggest a tense build-up and euphoric release",
    });
  });
});
