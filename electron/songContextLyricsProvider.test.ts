import { describe, expect, it, vi } from "vitest";
import {
  lyricsProviderEnabled,
  SongContextLyricsEnricher,
  summarizeLyricsVisualContext,
} from "./songContextLyricsProvider";
import type { TrackSongContext } from "./trackSourceContracts";

describe("SongContextLyricsEnricher", () => {
  it("stays disabled unless the provider is explicitly enabled", async () => {
    const fetchImpl = vi.fn();
    const enricher = new SongContextLyricsEnricher();
    const contexts = [songContext()];

    expect(lyricsProviderEnabled({ enabled: false })).toBe(false);
    await expect(enricher.enrich(contexts, { fetchImpl })).resolves.toBe(
      contexts,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("uses an exact cached match and never exposes or caches raw lyrics", async () => {
    const rawMarker = "UNIQUE_RAW_LYRICS_TAIL_94A1";
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            albumName: "Synthetic Album",
            artistName: "Test Artist",
            duration: 180,
            instrumental: false,
            plainLyrics: [
              "Dance move dance through the night",
              "Love and light, heart and light",
              "Dance move dance through the night",
              "Love and light, heart and light",
              "Dance move dance through the night",
              "Love and light, heart and light",
              rawMarker,
            ].join("\n"),
            trackName: "Midnight Motion",
          }),
        ),
    );
    const enricher = new SongContextLyricsEnricher();
    const options = {
      enabled: true,
      fetchImpl,
      maxLookups: 1,
      minIntervalMs: 0,
    };
    const [context] = await enricher.enrich([songContext()], options);
    const [cached] = await enricher.enrich([songContext()], options);

    expect(context).toMatchObject({
      contextSource: "lyrics-summary",
      lyricsProvider: "lrclib",
    });
    expect(context?.lyricsSummary).toContain("movement and dance");
    expect(context?.lyricsSummary).toContain("refrain-led structure");
    expect(JSON.stringify(context)).not.toContain(rawMarker);
    expect(cached).toEqual(context);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const [url, request] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toContain("/api/get-cached?");
    expect(String(url)).toContain("album_name=Synthetic+Album");
    expect(String(url)).not.toContain(rawMarker);
    expect(new Headers(request?.headers).get("user-agent")).toContain(
      "VJEngine",
    );
  });

  it("falls back to strict search matching after a cache miss", async () => {
    const fetchImpl = vi.fn(async (input: URL | RequestInfo) => {
      const url = String(input);
      if (url.includes("/get-cached")) {
        return new Response(null, { status: 404 });
      }
      return new Response(
        JSON.stringify([
          {
            artistName: "Different Artist",
            duration: 180,
            plainLyrics: "dance night light",
            trackName: "Midnight Motion",
          },
          {
            artistName: "Test Artist",
            duration: 180.8,
            plainLyrics: "water river rain wind water river",
            trackName: "Midnight Motion",
          },
        ]),
      );
    });
    const enricher = new SongContextLyricsEnricher();
    const [context] = await enricher.enrich([songContext()], {
      enabled: true,
      fetchImpl,
      minIntervalMs: 0,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(context?.lyricsSummary).toContain("nature and flowing space");
    expect(context?.lyricsSummary).not.toContain("night atmosphere");
  });

  it("can enrich in the background without delaying provider status", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            artistName: "Test Artist",
            duration: 180,
            plainLyrics: "dance move night light dance move",
            trackName: "Midnight Motion",
          }),
        ),
    );
    const enricher = new SongContextLyricsEnricher();
    const original = songContext();
    const first = await enricher.enrich([original], {
      blocking: false,
      enabled: true,
      fetchImpl,
      minIntervalMs: 0,
    });

    expect(first[0]).toBe(original);
    await vi.waitFor(async () => {
      const [cached] = await enricher.enrich([original], {
        blocking: false,
        enabled: true,
        fetchImpl,
        minIntervalMs: 0,
      });
      expect(cached?.lyricsProvider).toBe("lrclib");
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps mismatches unchanged and handles instrumental records safely", async () => {
    const mismatchFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify([
            {
              artistName: "Wrong Artist",
              duration: 180,
              plainLyrics: "this must not be used",
              trackName: "Wrong Track",
            },
          ]),
        ),
    );
    const enricher = new SongContextLyricsEnricher();
    const original = {
      ...songContext(),
      album: undefined,
      durationMs: undefined,
    };
    const [unchanged] = await enricher.enrich([original], {
      enabled: true,
      fetchImpl: mismatchFetch,
      minIntervalMs: 0,
    });

    expect(unchanged).toBe(original);
    expect(summarizeLyricsVisualContext({ instrumental: true })).toBe(
      "Instrumental track with no lyric text; use rhythm, arrangement, and track metadata for visual direction",
    );
  });
});

function songContext(): TrackSongContext {
  return {
    album: "Synthetic Album",
    artist: "Test Artist",
    contextSource: "metadata",
    contextSummary: "music-driven visual mood",
    durationMs: 180_000,
    id: "context-midnight-motion",
    lyricsSummary: "",
    position: 0,
    providerId: "spotify",
    searchTerm: "Midnight Motion Test Artist",
    source: "current",
    summary: "Track: Midnight Motion. Artist: Test Artist.",
    title: "Midnight Motion",
    trackId: "spotify:track:midnight-motion",
  };
}
