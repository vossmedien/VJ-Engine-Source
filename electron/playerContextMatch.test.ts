import { describe, expect, it } from "vitest";
import { selectContextClip, type ContextMatchClip } from "./playerContextMatch";

describe("player context matching", () => {
  it("uses BPM proximity as a strong match signal", () => {
    const clips: ContextMatchClip[] = [
      {
        bpm: 112,
        id: "slow-techno",
        qualityScore: 0.95,
        tags: ["techno"],
        title: "Slow Techno Room",
      },
      {
        contextText: "Generated for a track at 128 BPM.",
        id: "tempo-match",
        qualityScore: 0.45,
        title: "Club Movement",
      },
    ];

    expect(
      selectContextClip(clips, null, {
        bpm: 128,
        title: "Unknown Track",
      })?.id,
    ).toBe("tempo-match");
  });

  it("excludes recently loaded assets from context selection", () => {
    const clips: ContextMatchClip[] = [
      {
        assetId: "asset-a",
        contextText: "dark techno warehouse 128 BPM",
        id: "asset-a-segment",
        qualityScore: 1,
        title: "Best Match Segment",
      },
      {
        assetId: "asset-b",
        contextText: "dark techno warehouse 128 BPM",
        id: "asset-b",
        qualityScore: 0.6,
        title: "Fresh Match",
      },
    ];

    expect(
      selectContextClip(
        clips,
        null,
        {
          bpm: 128,
          genre: "Dark Techno",
          searchTerm: "dark techno warehouse",
          title: "Warehouse",
        },
        {
          excludedAssetIds: ["asset-a"],
        },
      )?.id,
    ).toBe("asset-b");
  });

  it("uses lyrics summaries as context terms", () => {
    const clips: ContextMatchClip[] = [
      {
        contextText: "slow abstract ocean visuals",
        id: "wrong-mood",
        title: "Ocean",
      },
      {
        contextText: "euphoric release underground crowd",
        id: "lyrics-match",
        title: "Crowd Release",
      },
    ];

    expect(
      selectContextClip(clips, null, {
        lyricsSummary: "tense build-up and euphoric release",
        title: "Unknown Track",
      })?.id,
    ).toBe("lyrics-match");
  });

  it("prioritizes clips generated for the exact current track", () => {
    const clips: ContextMatchClip[] = [
      {
        contextText: "dark techno warehouse 128 BPM",
        id: "generic-high-quality",
        qualityScore: 1,
        title: "Generic Warehouse Crowd",
      },
      {
        contextText: "soft club movement",
        id: "track-linked",
        qualityScore: 0.2,
        title: "Prepared Clip",
        trackIds: ["spotify:track:current"],
      },
    ];

    expect(
      selectContextClip(clips, null, {
        bpm: 128,
        title: "Current Track",
        trackId: "spotify:track:current",
      })?.id,
    ).toBe("track-linked");
  });

  it("rotates through several clips generated for the current track", () => {
    const clips: ContextMatchClip[] = [
      {
        assetId: "asset-a",
        id: "current-track-a",
        qualityScore: 0.8,
        title: "Prepared Current Track Clip A",
        trackIds: ["spotify:track:current"],
      },
      {
        assetId: "asset-b",
        id: "current-track-b",
        qualityScore: 0.6,
        title: "Prepared Current Track Clip B",
        trackIds: ["spotify:track:current"],
      },
    ];
    const context = {
      title: "Current Track",
      trackId: "spotify:track:current",
    };

    expect(selectContextClip(clips, null, context)?.id).toBe("current-track-a");
    expect(
      selectContextClip(clips, null, context, {
        excludedAssetIds: ["asset-a"],
      })?.id,
    ).toBe("current-track-b");
  });

  it("does not choose another track's linked clip over the current track", () => {
    const clips: ContextMatchClip[] = [
      {
        contextText: "Current Track Artist dark techno warehouse 128 BPM",
        id: "wrong-track",
        qualityScore: 1,
        title: "High score but different song",
        trackIds: ["spotify:track:other"],
      },
      {
        contextText: "soft club movement",
        id: "current-track",
        qualityScore: 0.1,
        title: "Prepared Current Track Clip",
        trackIds: ["spotify:track:current"],
      },
    ];

    expect(
      selectContextClip(clips, null, {
        artist: "Current Track Artist",
        bpm: 128,
        genre: "Dark Techno",
        searchTerm: "dark techno warehouse",
        title: "Current Track",
        trackId: "spotify:track:current",
      })?.id,
    ).toBe("current-track");
  });

  it("does not match stale AI clips through generic token fragments", () => {
    const clips: ContextMatchClip[] = [
      {
        contextText:
          "Style: photorealistic live-action footage. Lighting: authentic club lighting.",
        id: "old-ai-reference",
        qualityScore: 1,
        title: "AI Leben ist Therapie Referenzclip",
        trackIds: ["spotify:track:old"],
      },
      {
        contextText: "electronic dance remix crowd movement",
        id: "fresh-generic",
        qualityScore: 0.4,
        title: "Electronic Crowd Movement",
      },
    ];

    expect(
      selectContextClip(clips, null, {
        contextSummary:
          "Electronic Dance, music-driven visual mood, artist and title metadata",
        genre: "Electronic Dance",
        searchTerm: "Real Me Kid Simius Remix",
        title: "Real Me - Kid Simius Remix",
        trackId: "spotify:track:new",
      })?.id,
    ).toBe("fresh-generic");
  });

  it("falls back to a playable library clip when every asset belongs to another set track", () => {
    const clips: ContextMatchClip[] = [
      {
        id: "linked-low-quality",
        qualityScore: 0.2,
        title: "Prepared Set Clip A",
        trackIds: ["event-set:old-a"],
      },
      {
        id: "linked-high-quality",
        qualityScore: 0.9,
        title: "Prepared Set Clip B",
        trackIds: ["event-set:old-b"],
      },
    ];

    expect(
      selectContextClip(clips, null, {
        providerId: "spotify",
        source: "current",
        title: "New Spotify Track",
        trackId: "spotify-desktop:new",
      })?.id,
    ).toBe("linked-high-quality");
  });
});
