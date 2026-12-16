import { describe, expect, it, vi } from "vitest";
import {
  SongContextWebMetadataEnricher,
  webMetadataEnabled,
} from "./songContextWebMetadata";
import type { TrackSongContext } from "./trackSourceContracts";

describe("SongContextWebMetadataEnricher", () => {
  it("stays disabled unless explicitly enabled", async () => {
    const fetchImpl = vi.fn();
    const enricher = new SongContextWebMetadataEnricher();
    const contexts = [songContext()];

    expect(webMetadataEnabled({ enabled: false })).toBe(false);
    await expect(enricher.enrich(contexts, { fetchImpl })).resolves.toBe(
      contexts,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("builds a short safe web-summary from MusicBrainz metadata", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            recordings: [
              {
                title: "Concrete Heat",
                disambiguation: "club mix",
                "artist-credit": [{ artist: { name: "Codex DJ" } }],
                releases: [
                  {
                    title: "Warehouse Night",
                    date: "2026-07-05",
                    country: "DE",
                    "release-group": {
                      "primary-type": "Single",
                      "secondary-types": ["Remix"],
                    },
                  },
                ],
                tags: [{ name: "techno" }, { name: "warehouse" }],
              },
            ],
          }),
        ),
    );
    const enricher = new SongContextWebMetadataEnricher();
    const [context] = await enricher.enrich([songContext()], {
      enabled: true,
      fetchImpl,
      minIntervalMs: 0,
    });

    expect(context).toMatchObject({
      contextSource: "web-summary",
      contextSummary:
        "Web metadata: club mix, release Warehouse Night, Single, Remix, " +
        "released 2026, country DE, techno, warehouse",
      lyricsSummary:
        "Web metadata: club mix, release Warehouse Night, Single, Remix, " +
        "released 2026, country DE, techno, warehouse",
    });
    expect(context?.summary).toContain("Web/metadata summary");
    expect(context?.summary).toContain("No lyrics text is available or stored");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("does not replace explicit lyrics summaries", async () => {
    const fetchImpl = vi.fn();
    const enricher = new SongContextWebMetadataEnricher();
    const context = {
      ...songContext(),
      contextSource: "lyrics-summary" as const,
      lyricsSummary: "short approved lyrics mood",
    };
    const [result] = await enricher.enrich([context], {
      enabled: true,
      fetchImpl,
    });

    expect(result).toBe(context);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

function songContext(): TrackSongContext {
  return {
    artist: "Codex DJ",
    bpm: 136,
    contextSource: "metadata",
    contextSummary: "industrial techno, high-tempo rave energy",
    id: "context-concrete",
    lyricsSummary: "",
    position: 0,
    providerId: "spotify",
    searchTerm: "Concrete Heat Codex DJ industrial techno",
    source: "queue",
    summary: "Track: Concrete Heat. Artist: Codex DJ.",
    title: "Concrete Heat",
    trackId: "spotify:track:concrete",
  };
}
