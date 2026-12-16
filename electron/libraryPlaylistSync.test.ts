import { describe, expect, it } from "vitest";
import {
  appendContextLibraryClips,
  appendNewLibraryClips,
  clipIdSet,
  fillPlaylistFromLibrary,
  libraryLoadOptionsForActiveSet,
  libraryMaxSegmentsPerAssetForSync,
  libraryMinNetworkDurationForSync,
  libraryLoadLimitForSync,
  libraryLoadLimitForTarget,
  libraryMinNetworkMotionForSync,
  syncLibraryPlaylist,
} from "./libraryPlaylistSync";
import {
  createInitialPlayerState,
  type MediaClip,
  type PlayerState,
} from "./playerState";

describe("library playlist sync", () => {
  it("appends only newly discovered library clips", () => {
    const currentPlaylist = [testClip("queued-a"), testClip("known-library")];
    const libraryClips = [
      testClip("known-library"),
      testClip("new-library"),
      testClip("queued-a"),
    ];
    const merged = appendNewLibraryClips({
      currentPlaylist,
      knownClipIds: new Set(["known-library"]),
      libraryClips,
    });

    expect(merged.appendedClipIds).toEqual(["new-library"]);
    expect(merged.playlist.map((clip) => clip.id)).toEqual([
      "queued-a",
      "known-library",
      "new-library",
    ]);
  });

  it("builds a fresh known-id set from the current library", () => {
    expect([...clipIdSet([testClip("a"), testClip("b")])]).toEqual(["a", "b"]);
  });

  it("keeps the default library limit unless a larger set target needs it", () => {
    expect(libraryLoadLimitForTarget(undefined)).toBeUndefined();
    expect(libraryLoadLimitForTarget(45)).toBeUndefined();
    expect(libraryLoadLimitForTarget(120)).toBe(120);
    expect(libraryLoadLimitForTarget(300)).toBe(200);
    expect(libraryLoadLimitForSync("append-new", undefined)).toBe(200);
  });

  it("keeps one source segment per asset for long set fill targets", () => {
    expect(libraryMaxSegmentsPerAssetForSync("replace", 7200)).toBeUndefined();
    expect(
      libraryMaxSegmentsPerAssetForSync("fill-target", 9 * 60),
    ).toBeUndefined();
    expect(
      libraryMaxSegmentsPerAssetForSync("fill-target", 15 * 60),
    ).toBeUndefined();
    expect(libraryMaxSegmentsPerAssetForSync("fill-target", 45 * 60)).toBe(1);
    expect(libraryMaxSegmentsPerAssetForSync("fill-target", 120 * 60)).toBe(1);
  });

  it("uses long-set load options while an autopilot set is active", () => {
    expect(
      libraryLoadOptionsForActiveSet({
        activeSetTargetDurationSeconds: 120 * 60,
        minDurationSeconds: 10,
        mode: "replace",
      }),
    ).toEqual({
      limit: 500,
      maxSegmentsPerAsset: 1,
      minNetworkDurationSeconds: 10,
      minNetworkMotion: 0.02,
    });
    expect(
      libraryLoadOptionsForActiveSet({
        mode: "replace",
      }),
    ).toEqual({
      limit: undefined,
      maxSegmentsPerAsset: undefined,
      minNetworkDurationSeconds: 10,
      minNetworkMotion: undefined,
    });
  });

  it("uses an explicit playlist-safe network duration for sync", () => {
    expect(libraryMinNetworkDurationForSync("fill-target", 10)).toBe(10);
    expect(libraryMinNetworkDurationForSync("fill-target", 3)).toBe(5);
    expect(libraryMinNetworkDurationForSync("append-new", 10)).toBe(10);
  });

  it("only relaxes the motion gate for set fill-target sync", () => {
    expect(libraryMinNetworkMotionForSync("fill-target")).toBe(0.02);
    expect(libraryMinNetworkMotionForSync("append-new")).toBeUndefined();
    expect(libraryMinNetworkMotionForSync("replace")).toBeUndefined();
  });

  it("fills a set playlist from known library clips up to the target", () => {
    const filled = fillPlaylistFromLibrary({
      currentPlaylist: [testClip("queued-a")],
      libraryClips: [
        testClip("known-library"),
        testClip("queued-a"),
        testClip("known-library-2"),
      ],
      targetCount: 3,
    });

    expect(filled.appendedClipIds).toEqual([
      "known-library",
      "known-library-2",
    ]);
    expect(filled.playlist.map((clip) => clip.id)).toEqual([
      "queued-a",
      "known-library",
      "known-library-2",
    ]);
  });

  it("keeps filling when clip count is reached but duration is still short", () => {
    const filled = fillPlaylistFromLibrary({
      currentPlaylist: [
        testClip("short-a", "AI Short A", { durationSeconds: 8 }),
        testClip("short-b", "AI Short B", { durationSeconds: 8 }),
      ],
      libraryClips: [
        testClip("long-a", "Club Crowd A", { durationSeconds: 60 }),
        testClip("long-b", "Club Crowd B", { durationSeconds: 60 }),
      ],
      targetCount: 2,
      targetDurationSeconds: 90,
    });

    expect(filled.appendedClipIds).toEqual(["long-a"]);
    expect(filled.playlist.map((clip) => clip.id)).toEqual([
      "short-a",
      "short-b",
      "long-a",
    ]);
  });

  it("stops filling when duration is covered before the planning count", () => {
    const filled = fillPlaylistFromLibrary({
      currentPlaylist: [
        testClip("long-a", "Club Crowd A", { durationSeconds: 90 }),
        testClip("long-b", "Club Crowd B", { durationSeconds: 90 }),
      ],
      libraryClips: [
        testClip("extra-a", "Extra Crowd A", { durationSeconds: 60 }),
      ],
      targetCount: 160,
      targetDurationSeconds: 90,
    });

    expect(filled.appendedClipIds).toEqual([]);
    expect(filled.playlist.map((clip) => clip.id)).toEqual([
      "long-a",
      "long-b",
    ]);
  });

  it("prefers active track matches when appending newly discovered clips", () => {
    const initialState = withLibraryStatus(
      createInitialPlayerState([testClip("known-library")]),
      1,
    );
    const synced = syncLibraryPlaylist({
      knownClipIds: new Set(["known-library"]),
      libraryClips: [
        testClip("known-library"),
        testClip("generic-new", "High Quality Generic Crowd", {
          qualityScore: 1,
        }),
        testClip("track-new", "Prepared Track Clip", {
          contextText: "Release Track DJ Summary dark techno crowd",
          qualityScore: 0.4,
        }),
      ],
      libraryStatus: libraryStatus(3),
      mode: "append-new",
      state: withTrackContext(initialState),
    });

    expect(synced.state.playlist.map((clip) => clip.id)).toEqual([
      "known-library",
      "track-new",
      "generic-new",
    ]);
  });

  it("prefers active track matches when replacing the initial library", () => {
    const initialState = withTrackContext(
      createInitialPlayerState([testClip("demo")]),
    );
    const synced = syncLibraryPlaylist({
      knownClipIds: new Set(),
      libraryClips: [
        testClip("generic-new", "High Quality Generic Crowd", {
          qualityScore: 1,
        }),
        testClip("track-new", "Prepared Track Clip", {
          trackIds: ["manual-release"],
          qualityScore: 0.2,
        }),
      ],
      libraryStatus: libraryStatus(2),
      mode: "replace",
      state: initialState,
    });

    expect(synced.state.playlist.map((clip) => clip.id)).toEqual([
      "track-new",
      "generic-new",
    ]);
  });

  it("does not restore demo clips when the library is empty", () => {
    const initialState = createInitialPlayerState([testClip("old-demo")]);
    const synced = syncLibraryPlaylist({
      knownClipIds: new Set(["old-demo"]),
      libraryClips: [],
      libraryStatus: {
        ...libraryStatus(0),
        activeSource: "demo",
      },
      mode: "replace",
      state: initialState,
    });

    expect(synced.state.playlist).toEqual([]);
    expect([...synced.knownClipIds]).toEqual([]);
  });

  it("prefers active track matches when filling playlist slots", () => {
    const initialState = createInitialPlayerState([testClip("known-library")]);
    const filled = fillPlaylistFromLibrary({
      currentPlaylist: initialState.playlist,
      libraryClips: [
        testClip("generic-new", "High Quality Generic Crowd", {
          qualityScore: 1,
        }),
        testClip("track-new", "Prepared Track Clip", {
          trackIds: ["manual-release"],
          qualityScore: 0.2,
        }),
      ],
      targetCount: 3,
      trackContext: withTrackContext(initialState).controls.trackContext,
    });

    expect(filled.playlist.map((clip) => clip.id)).toEqual([
      "known-library",
      "track-new",
      "generic-new",
    ]);
  });

  it("appends only a small set of clips linked to the active track", () => {
    const initialState = withLibraryStatus(
      withTrackContext(createInitialPlayerState([testClip("known-library")])),
      1,
    );
    const appended = appendContextLibraryClips({
      currentPlaylist: initialState.playlist,
      libraryClips: [
        testClip("generic-new", "High Quality Generic Crowd", {
          contextText: "dark techno warehouse 132 BPM",
          qualityScore: 1,
        }),
        testClip("track-new-a", "Prepared Track Clip A", {
          qualityScore: 0.2,
          trackIds: ["manual-release"],
        }),
        testClip("track-new-b", "Prepared Track Clip B", {
          qualityScore: 0.1,
          trackIds: ["manual-release"],
        }),
      ],
      maxClips: 1,
      trackContext: initialState.controls.trackContext,
    });

    expect(appended.appendedClipIds).toEqual(["track-new-a"]);
    expect(appended.playlist.map((clip) => clip.id)).toEqual([
      "known-library",
      "track-new-a",
    ]);
  });

  it("can queue several different clips linked to the same active track", () => {
    const initialState = withTrackContext(
      createInitialPlayerState([testClip("known-library")]),
    );
    const appended = appendContextLibraryClips({
      currentPlaylist: initialState.playlist,
      libraryClips: [
        testClip("track-new-a", "Prepared Track Clip A", {
          assetId: "track-asset-a",
          qualityScore: 0.8,
          trackIds: ["manual-release"],
        }),
        testClip("track-new-b", "Prepared Track Clip B", {
          assetId: "track-asset-b",
          qualityScore: 0.6,
          trackIds: ["manual-release"],
        }),
        testClip("generic-new", "Generic Crowd", {
          contextText: "unrelated house visuals",
          qualityScore: 1,
        }),
      ],
      maxClips: 3,
      trackContext: initialState.controls.trackContext,
    });

    expect(appended.appendedClipIds).toEqual(["track-new-a", "track-new-b"]);
    expect(appended.playlist.map((clip) => clip.id)).toEqual([
      "known-library",
      "track-new-a",
      "track-new-b",
    ]);
  });

  it("syncs active track links without flooding the playlist on track changes", () => {
    const initialState = withLibraryStatus(
      withTrackContext(createInitialPlayerState([testClip("known-library")])),
      1,
    );
    const synced = syncLibraryPlaylist({
      knownClipIds: new Set(["known-library"]),
      libraryClips: [
        testClip("generic-new", "Generic Crowd", { qualityScore: 1 }),
        testClip("track-new-a", "Prepared Track Clip A", {
          trackIds: ["manual-release"],
        }),
        testClip("track-new-b", "Prepared Track Clip B", {
          trackIds: ["manual-release"],
        }),
      ],
      libraryStatus: libraryStatus(3),
      mode: "append-context",
      state: initialState,
      targetCount: 1,
    });

    expect(synced.state.playlist.map((clip) => clip.id)).toEqual([
      "known-library",
      "track-new-a",
    ]);
  });

  it("can append a known library clip when pregeneration adds a track link", () => {
    const initialState = withLibraryStatus(
      withTrackContext(createInitialPlayerState([testClip("known-library")])),
      2,
    );
    const synced = syncLibraryPlaylist({
      knownClipIds: new Set(["known-library", "known-linked"]),
      libraryClips: [
        testClip("known-library"),
        testClip("known-linked", "Existing Asset Now Linked", {
          trackIds: ["manual-release"],
        }),
      ],
      libraryStatus: libraryStatus(2),
      mode: "append-context",
      state: initialState,
      targetCount: 1,
    });

    expect(synced.state.playlist.map((clip) => clip.id)).toEqual([
      "known-library",
      "known-linked",
    ]);
  });

  it("does not append generic clips in active-track sync mode", () => {
    const initialState = withLibraryStatus(
      withTrackContext(createInitialPlayerState([testClip("known-library")])),
      1,
    );
    const synced = syncLibraryPlaylist({
      knownClipIds: new Set(["known-library"]),
      libraryClips: [
        testClip("generic-new", "Generic Crowd", {
          contextText: "unrelated house visuals",
          qualityScore: 1,
        }),
      ],
      libraryStatus: libraryStatus(2),
      mode: "append-context",
      state: initialState,
      targetCount: 3,
    });

    expect(synced.state.playlist.map((clip) => clip.id)).toEqual([
      "known-library",
    ]);
  });

  it("does not fill a set with another segment of the same asset", () => {
    const filled = fillPlaylistFromLibrary({
      currentPlaylist: [
        testClip(
          "asset-live:seg:0000",
          "Gabber sesh with security guard at Defqon · 0:00-0:08",
          {
            assetId: "asset-live",
            segmentEndSeconds: 8,
            segmentId: "0000",
            segmentStartSeconds: 0,
          },
        ),
      ],
      libraryClips: [
        testClip(
          "asset-live:seg:0001",
          "Gabber sesh with security guard at Defqon · 0:08-0:16",
          {
            assetId: "asset-live",
            segmentEndSeconds: 16,
            segmentId: "0001",
            segmentStartSeconds: 8,
          },
        ),
        testClip("asset-next", "Warehouse Crowd"),
        testClip("asset-after", "Club Dancers"),
      ],
      targetCount: 3,
    });

    expect(filled.appendedClipIds).toEqual(["asset-next", "asset-after"]);
    expect(filled.playlist.map((clip) => clip.id)).toEqual([
      "asset-live:seg:0000",
      "asset-next",
      "asset-after",
    ]);
  });

  it("dedupes repeated asset segments while filling a set", () => {
    const filled = fillPlaylistFromLibrary({
      currentPlaylist: [
        testClip("asset-live:seg:0000", "Long Clip · 0:00-0:24", {
          assetId: "asset-live",
          segmentEndSeconds: 24,
          segmentId: "0000",
          segmentStartSeconds: 0,
        }),
        testClip("asset-live:seg:0001", "Long Clip · 0:24-0:48", {
          assetId: "asset-live",
          segmentEndSeconds: 48,
          segmentId: "0001",
          segmentStartSeconds: 24,
        }),
        testClip("asset-live:seg:0002", "Long Clip · 0:48-1:12", {
          assetId: "asset-live",
          segmentEndSeconds: 72,
          segmentId: "0002",
          segmentStartSeconds: 48,
        }),
      ],
      libraryClips: [
        testClip("asset-live:seg:0003", "Long Clip · 1:12-1:36", {
          assetId: "asset-live",
          segmentEndSeconds: 96,
          segmentId: "0003",
          segmentStartSeconds: 72,
        }),
        testClip("asset-next", "Warehouse Crowd"),
      ],
      targetCount: 5,
    });

    expect(filled.appendedClipIds).toEqual(["asset-next"]);
    expect(filled.playlist.map((clip) => clip.id)).toEqual([
      "asset-live:seg:0000",
      "asset-next",
    ]);
  });

  it("uses extra non-overlapping segments for long set coverage", () => {
    const filled = fillPlaylistFromLibrary({
      currentPlaylist: [
        testClip("asset-live:seg:0000", "Long Clip · 0:00-1:00", {
          assetId: "asset-live",
          durationSeconds: 60,
          segmentEndSeconds: 60,
          segmentId: "0000",
          segmentStartSeconds: 0,
        }),
      ],
      libraryClips: [
        testClip("asset-live:seg:0000", "Long Clip · 0:00-1:00", {
          assetId: "asset-live",
          durationSeconds: 60,
          segmentEndSeconds: 60,
          segmentId: "0000",
          segmentStartSeconds: 0,
        }),
        testClip("asset-live:seg:0001", "Long Clip · 1:00-2:00", {
          assetId: "asset-live",
          durationSeconds: 60,
          segmentEndSeconds: 120,
          segmentId: "0001",
          segmentStartSeconds: 60,
        }),
        testClip("asset-live:seg:0002", "Long Clip · 2:00-3:00", {
          assetId: "asset-live",
          durationSeconds: 60,
          segmentEndSeconds: 180,
          segmentId: "0002",
          segmentStartSeconds: 120,
        }),
        testClip("asset-live:seg:0003", "Long Clip · 3:00-4:00", {
          assetId: "asset-live",
          durationSeconds: 60,
          segmentEndSeconds: 240,
          segmentId: "0003",
          segmentStartSeconds: 180,
        }),
      ],
      maxSegmentsPerAsset: 3,
      targetCount: 1,
      targetDurationSeconds: 135,
    });

    expect(filled.appendedClipIds).toEqual([
      "asset-live:seg:0001",
      "asset-live:seg:0002",
    ]);
    expect(filled.playlist.map((clip) => clip.id)).toEqual([
      "asset-live:seg:0000",
      "asset-live:seg:0001",
      "asset-live:seg:0002",
    ]);
  });

  it("keeps queue order and appends new clips during operations refresh", () => {
    const initialState = createInitialPlayerState([
      testClip("known-library"),
      testClip("manual-queue"),
    ]);
    const synced = syncLibraryPlaylist({
      knownClipIds: new Set(["known-library"]),
      libraryClips: [testClip("known-library"), testClip("new-library")],
      libraryStatus: libraryStatus(2),
      mode: "append-new",
      state: {
        ...initialState,
        controls: {
          ...initialState.controls,
          libraryStatus: libraryStatus(1),
        },
      },
    });

    expect(synced.state.playlist.map((clip) => clip.id)).toEqual([
      "known-library",
      "manual-queue",
      "new-library",
    ]);
    expect([...synced.knownClipIds]).toEqual(["known-library", "new-library"]);
  });

  it("preserves manual queue order during library replacement refreshes", () => {
    const initialState = withLibraryStatus(
      createInitialPlayerState([
        testClip("manual-second", "Manual Second"),
        testClip("manual-first", "Manual First"),
      ]),
      2,
    );
    const synced = syncLibraryPlaylist({
      knownClipIds: new Set(["manual-first", "manual-second"]),
      libraryClips: [
        testClip("manual-first", "Manual First"),
        testClip("manual-second", "Manual Second"),
        testClip("new-discovery", "New Discovery"),
      ],
      libraryStatus: libraryStatus(3),
      mode: "replace",
      state: initialState,
    });

    expect(synced.state.playlist.map((clip) => clip.id)).toEqual([
      "manual-second",
      "manual-first",
      "new-discovery",
    ]);
  });

  it("deduplicates near-identical AI prompt titles during replacement", () => {
    const initialState = createInitialPlayerState([testClip("demo")]);
    const synced = syncLibraryPlaylist({
      knownClipIds: new Set(),
      libraryClips: [
        testClip(
          "ai-a",
          "AI Crowd in einem Club, ein roter Ball hüpft durch die Menge. " +
            "Style: photorealistic live-action footage.",
          { providerId: "ai-google" },
        ),
        testClip(
          "ai-b",
          "AI Crowd in einem Club, ein roter Ball hüpft durch die Menge",
          { providerId: "ai-google" },
        ),
        testClip("youtube-a", "Warehouse Crowd", { providerId: "youtube" }),
      ],
      libraryStatus: libraryStatus(3),
      mode: "replace",
      state: initialState,
    });

    expect(synced.state.playlist.map((clip) => clip.id)).toEqual([
      "ai-a",
      "youtube-a",
    ]);
  });

  it("fills missing library clips during set autopilot refresh", () => {
    const initialState = createInitialPlayerState([
      testClip("known-library"),
      testClip("manual-queue"),
    ]);
    const synced = syncLibraryPlaylist({
      knownClipIds: new Set(["known-library", "known-library-2"]),
      libraryClips: [
        testClip("known-library"),
        testClip("known-library-2"),
        testClip("known-library-3"),
      ],
      libraryStatus: libraryStatus(3),
      mode: "fill-target",
      state: {
        ...initialState,
        controls: {
          ...initialState.controls,
          libraryStatus: libraryStatus(2),
        },
      },
      targetCount: 4,
    });

    expect(synced.state.playlist.map((clip) => clip.id)).toEqual([
      "known-library",
      "manual-queue",
      "known-library-2",
      "known-library-3",
    ]);
  });

  it("syncs set autopilot by duration coverage, not only item count", () => {
    const initialState = createInitialPlayerState([
      testClip("short-a", "AI Short A", { durationSeconds: 8 }),
      testClip("short-b", "AI Short B", { durationSeconds: 8 }),
    ]);
    const synced = syncLibraryPlaylist({
      knownClipIds: new Set(["short-a", "short-b"]),
      libraryClips: [
        testClip("short-a", "AI Short A", { durationSeconds: 8 }),
        testClip("short-b", "AI Short B", { durationSeconds: 8 }),
        testClip("long-a", "Club Crowd A", { durationSeconds: 60 }),
        testClip("long-b", "Club Crowd B", { durationSeconds: 60 }),
      ],
      libraryStatus: libraryStatus(4),
      mode: "fill-target",
      state: withLibraryStatus(initialState, 2),
      targetCount: 2,
      targetDurationSeconds: 90,
    });

    const expectedClipIds = ["short-a", "short-b", "long-a", "long-b"];
    expect(synced.state.playlist.map((clip) => clip.id)).toEqual(
      expectedClipIds,
    );
    expect([...synced.knownClipIds]).toEqual(expectedClipIds);
  });

  it("does not mark unqueued fill-target clips as already appended", () => {
    const initialState = createInitialPlayerState([testClip("known-library")]);
    const filled = syncLibraryPlaylist({
      knownClipIds: new Set(["known-library"]),
      libraryClips: [testClip("known-library"), testClip("fresh-discovery")],
      libraryStatus: libraryStatus(2),
      mode: "fill-target",
      state: {
        ...initialState,
        controls: {
          ...initialState.controls,
          libraryStatus: libraryStatus(1),
        },
      },
      targetCount: 1,
    });

    expect(filled.state.playlist.map((clip) => clip.id)).toEqual([
      "known-library",
    ]);
    expect([...filled.knownClipIds]).toEqual(["known-library"]);

    const appended = syncLibraryPlaylist({
      knownClipIds: filled.knownClipIds,
      libraryClips: [testClip("known-library"), testClip("fresh-discovery")],
      libraryStatus: libraryStatus(2),
      mode: "append-new",
      state: filled.state,
    });

    expect(appended.state.playlist.map((clip) => clip.id)).toEqual([
      "known-library",
      "fresh-discovery",
    ]);
  });
});

function testClip(
  id: string,
  title = id,
  overrides: Partial<MediaClip> = {},
): MediaClip {
  return {
    id,
    assetId: overrides.assetId ?? id,
    durationSeconds: 60,
    providerId: overrides.providerId ?? "youtube",
    source: "provider",
    src: `media://${id}`,
    title,
    ...overrides,
  };
}

function libraryStatus(
  readyCount: number,
): PlayerState["controls"]["libraryStatus"] {
  return {
    activeSource: "library",
    discoveryStatus: "idle",
    duplicateCount: 0,
    errorCount: 0,
    networkRequired: false,
    readyCount,
  };
}

function withTrackContext(state: PlayerState): PlayerState {
  return {
    ...state,
    controls: {
      ...state.controls,
      trackContext: {
        artist: "DJ Summary",
        contextSource: "metadata",
        contextSummary: "dark techno crowd",
        id: "context-release",
        searchTerm: "Release Track DJ Summary dark techno crowd",
        title: "Release Track",
        trackId: "manual-release",
      },
    },
  };
}

function withLibraryStatus(
  state: PlayerState,
  readyCount: number,
): PlayerState {
  return {
    ...state,
    controls: {
      ...state.controls,
      libraryStatus: libraryStatus(readyCount),
    },
  };
}
