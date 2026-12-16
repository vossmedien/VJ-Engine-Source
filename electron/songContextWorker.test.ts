import { describe, expect, it } from "vitest";
import { buildTrackSongContexts } from "./songContextWorker";
import { liveSourceFixture } from "./trackProviderTestFixtures";
import type { TrackTimelineItem } from "./trackSourceContracts";

describe("buildTrackSongContexts", () => {
  it("orders Curator current and next before the offline setlist", () => {
    const contexts = buildTrackSongContexts({
      liveSource: liveSourceFixture({
        connected: true,
        currentTrack: track("now", "Now Track", "current", "playlist-curator"),
        enabled: true,
        upcomingTracks: [
          track("next", "Next Track", "queue", "playlist-curator"),
        ],
      }),
      manualSetlist: manual([
        track("manual", "Manual Track", "setlist", "manual-setlist"),
      ]),
    });

    expect(contexts.map((context) => context.title)).toEqual([
      "Now Track",
      "Next Track",
      "Manual Track",
    ]);
    expect(contexts[0]).toMatchObject({
      contextSource: "metadata",
      providerId: "playlist-curator",
      position: 0,
    });
  });

  it("starts an offline setlist at its active position", () => {
    const tracks = [
      track("one", "First", "setlist", "manual-setlist"),
      track("two", "Second", "setlist", "manual-setlist"),
      track("three", "Third", "setlist", "manual-setlist"),
    ];
    const contexts = buildTrackSongContexts({
      liveSource: liveSourceFixture(),
      manualSetlist: {
        ...manual(tracks),
        activeIndex: 1,
        activeTrack: tracks[1]!,
      },
    });

    expect(contexts.map((context) => context.title)).toEqual([
      "Second",
      "Third",
    ]);
  });

  it("deduplicates matching live and manual tracks", () => {
    const current = track("live", "Same Track", "current", "playlist-curator");
    const manualCopy = {
      ...current,
      id: "manual",
      providerId: "manual-setlist" as const,
      source: "setlist" as const,
    };
    const contexts = buildTrackSongContexts({
      liveSource: liveSourceFixture({ currentTrack: current }),
      manualSetlist: manual([manualCopy]),
    });

    expect(contexts).toHaveLength(1);
  });

  it("uses ShazamKit only when Curator has no current track", () => {
    const contexts = buildTrackSongContexts({
      fallbackTrack: track(
        "recognized",
        "Recognized",
        "recognized",
        "shazamkit",
      ),
      liveSource: liveSourceFixture(),
      manualSetlist: manual([]),
    });

    expect(contexts[0]).toMatchObject({
      title: "Recognized",
      providerId: "shazamkit",
    });
  });

  it("prefers a direct desktop player over an unrelated active set", () => {
    const direct = track(
      "spotify-now",
      "Direct Spotify Track",
      "current",
      "spotify",
    );
    const contexts = buildTrackSongContexts({
      liveSource: liveSourceFixture({
        currentTrack: track(
          "set-track",
          "Event Set Track",
          "current",
          "playlist-curator",
        ),
      }),
      manualSetlist: manual([]),
      playbackSources: [
        {
          id: "spotify-desktop",
          name: "Spotify Desktop",
          kind: "desktop-player",
          available: true,
          connected: true,
          running: true,
          capabilities: { currentTrack: true, upcomingTracks: false },
          currentTrack: direct,
          upcomingTracks: [],
        },
      ],
    });

    expect(contexts.map((context) => context.title)).toEqual([
      "Direct Spotify Track",
    ]);
    expect(contexts[0]?.providerId).toBe("spotify");
  });

  it("does not replace an authoritative plan-only source with Curator playback", () => {
    const contexts = buildTrackSongContexts({
      liveSource: liveSourceFixture({
        currentTrack: track(
          "set-track",
          "Unrelated Event Set Track",
          "current",
          "playlist-curator",
        ),
      }),
      manualSetlist: manual([]),
      playbackSources: [
        {
          authoritative: true,
          available: true,
          capabilities: { currentTrack: false, upcomingTracks: true },
          connected: true,
          currentTrack: null,
          id: "generic-file",
          kind: "desktop-player",
          name: "Now Playing File",
          running: true,
          upcomingTracks: [
            track("planned-next", "Planned Next", "queue", "generic-file"),
          ],
        },
      ],
    });

    expect(contexts.map((context) => context.title)).toEqual(["Planned Next"]);
  });

  it("keeps summaries safe and searchable without lyric text output", () => {
    const summaryTrack = {
      ...track("summary", "Release", "setlist", "manual-setlist"),
      contextSource: "lyrics-summary" as const,
      lyricsSummary: "tense build-up and euphoric release",
    };
    const [context] = buildTrackSongContexts({
      liveSource: liveSourceFixture(),
      manualSetlist: manual([summaryTrack]),
    });

    expect(context).toMatchObject({
      contextSource: "lyrics-summary",
      lyricsSummary: "tense build-up and euphoric release",
    });
    expect(context?.summary).toContain("Do not quote lyrics");
  });

  it("keeps remix, musical key and canonical identity in visual context", () => {
    const richTrack = {
      ...track("deck-7", "Pulse", "loaded-deck", "virtualdj"),
      canonicalKey: "isrc:DEABC2612345",
      isrc: "DEABC2612345",
      musicalKey: "8A",
      providerTrackId: "deck-7",
      remix: "Warehouse Remix",
    };
    const [context] = buildTrackSongContexts({
      liveSource: liveSourceFixture(),
      manualSetlist: manual([]),
      playbackSources: [
        {
          authoritative: true,
          available: true,
          capabilities: {
            currentTrack: false,
            loadedDecks: true,
            upcomingTracks: false,
          },
          connected: true,
          currentTrack: null,
          id: "virtualdj",
          kind: "dj-software",
          loadedTracks: [richTrack],
          name: "VirtualDJ",
          running: true,
          upcomingTracks: [],
        },
      ],
    });

    expect(context).toMatchObject({
      canonicalKey: "isrc:DEABC2612345",
      isrc: "DEABC2612345",
      musicalKey: "8A",
      providerTrackId: "deck-7",
      remix: "Warehouse Remix",
    });
    expect(context?.searchTerm).toContain("Warehouse Remix");
    expect(context?.searchTerm).toContain("8A");
  });
});

function track(
  id: string,
  title: string,
  source: TrackTimelineItem["source"],
  providerId: TrackTimelineItem["providerId"],
): TrackTimelineItem {
  return { artists: ["DJ Test"], id, providerId, source, title };
}

function manual(tracks: TrackTimelineItem[]) {
  return {
    activeIndex: tracks.length ? 0 : null,
    activeTrack: tracks[0] ?? null,
    configured: tracks.length > 0,
    count: tracks.length,
    id: "manual-setlist" as const,
    sourceLabel: "Offline",
    tracks,
  };
}
