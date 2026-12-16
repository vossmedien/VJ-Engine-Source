import { describe, expect, it, vi } from "vitest";
import {
  createInitialPlayerState,
  reducePlayerState,
  type MediaClip,
} from "./playerState";

const clips: MediaClip[] = [
  {
    durationSeconds: 6,
    id: "clip-a",
    source: "provider",
    src: "/clip-a.mp4",
    title: "Clip A",
  },
  {
    durationSeconds: 6,
    id: "clip-b",
    source: "provider",
    src: "/clip-b.mp4",
    title: "Clip B",
  },
  {
    durationSeconds: 6,
    id: "clip-c",
    source: "provider",
    src: "/clip-c.mp4",
    title: "Clip C",
  },
];

function numberedClips(count: number): MediaClip[] {
  return Array.from({ length: count }, (_, index) => ({
    assetId: `asset-${index}`,
    durationSeconds: 6,
    id: `clip-${index}`,
    source: "provider" as const,
    src: `/clip-${index}.mp4`,
    title: `Clip ${index}`,
  }));
}

function segmentClip(id: string, start: number, end: number): MediaClip {
  return {
    assetId: "asset-long",
    durationSeconds: end - start,
    id: `asset-long:seg:${id}`,
    segmentEndSeconds: end,
    segmentId: id,
    segmentStartSeconds: start,
    source: "provider",
    src: "/asset-long.mp4",
    title: `Long Clip ${id}`,
  };
}

describe("electron player queue timing", () => {
  it("restarts the scheduler window after manually playing a clip", () => {
    const initial = createInitialPlayerState(clips);
    const state = {
      ...initial,
      visual: {
        ...initial.visual,
        frame: {
          ...initial.visual.frame,
          beatIndex: 120,
          bpm: 120,
          mode: "locked" as const,
        },
        lastSwitchBeat: 16,
        nextSwitchBeat: 20,
      },
    };
    const played = reducePlayerState(state, {
      type: "play-clip",
      clipId: "clip-c",
    });

    expect(played.visual.lastSwitchBeat).toBe(120);
    expect(played.visual.nextSwitchBeat).toBe(136);
  });

  it("restarts the scheduler window after manual next and deck loads", () => {
    const initial = createInitialPlayerState(clips);
    const state = {
      ...initial,
      visual: {
        ...initial.visual,
        frame: {
          ...initial.visual.frame,
          beatIndex: 120,
          bpm: 120,
          mode: "locked" as const,
        },
        lastSwitchBeat: 16,
        nextSwitchBeat: 20,
      },
    };
    const next = reducePlayerState(state, { type: "next" });
    const assigned = reducePlayerState(state, {
      type: "assign-layer",
      layer: "B",
      clipId: "clip-c",
    });

    expect(next.visual.lastSwitchBeat).toBe(120);
    expect(next.visual.nextSwitchBeat).toBe(136);
    expect(assigned.visual.lastSwitchBeat).toBe(120);
    expect(assigned.visual.nextSwitchBeat).toBe(136);
  });

  it("resets stale scheduler windows when the beat epoch restarts", () => {
    const initial = createInitialPlayerState(clips);
    const state = {
      ...initial,
      visual: {
        ...initial.visual,
        frame: {
          ...initial.visual.frame,
          beatIndex: 220,
          bpm: 130,
          mode: "locked" as const,
        },
        lastSwitchBeat: 219,
        nextSwitchBeat: 347,
      },
    };
    const framed = reducePlayerState(state, {
      type: "scheduler-frame",
      crossfadeMs: 1200,
      frame: {
        ...schedulerSwitchCommandShape().frame,
        atMs: 2000,
        beatIndex: 55,
        bpm: 130,
      },
      message: "Scheduler locked to 128-beat boundaries.",
      nextSwitchBeat: 128,
      playbackRates: { A: 1, B: 1 },
    });

    expect(framed.visual.lastSwitchBeat).toBeNull();
    expect(framed.visual.nextSwitchBeat).toBe(128);
  });

  it("keeps loop-limit advances away from recently played assets", () => {
    const state = createInitialPlayerState([
      { ...clips[0], assetId: "asset-a" },
      { ...clips[1], assetId: "asset-b" },
      { ...clips[2], assetId: "asset-c" },
      {
        assetId: "asset-d",
        durationSeconds: 6,
        id: "clip-d",
        source: "provider",
        src: "/clip-d.mp4",
        title: "Clip D",
      },
    ]);
    const loopLimitNext = reducePlayerState(
      {
        ...state,
        playbackHistory: {
          recentAssetIds: ["asset-a", "asset-c"],
          recentClipIds: ["clip-a", "clip-c"],
        },
      },
      { type: "loop-limit-next" },
    );

    expect(loopLimitNext.selectedClipId).toBe("clip-d");
    expect(loopLimitNext.layers.B.clipId).toBe("clip-d");
  });

  it("marks the visible deck clip as selected after crossfade changes", () => {
    const initial = createInitialPlayerState(clips);
    const fadedToB = reducePlayerState(initial, {
      type: "set-crossfade",
      value: 1,
    });
    const fadedToA = reducePlayerState(fadedToB, {
      type: "set-crossfade",
      value: 0,
    });

    expect(fadedToB.activeLayer).toBe("B");
    expect(fadedToB.selectedClipId).toBe("clip-b");
    expect(fadedToA.activeLayer).toBe("A");
    expect(fadedToA.selectedClipId).toBe("clip-a");
  });

  it("plays a library-only clip after adding it to the queue", () => {
    const state = createInitialPlayerState(clips);
    const played = reducePlayerState(state, {
      type: "play-library-clip",
      clip: {
        assetId: "asset-library",
        durationSeconds: 90,
        id: "asset-library",
        providerId: "youtube",
        source: "provider",
        src: "/asset-library.mp4",
        title: "Library Crowd Clip",
      },
    });

    expect(played.playlist.map((clip) => clip.id)).toContain("asset-library");
    expect(played.selectedClipId).toBe("asset-library");
    expect(played.layers.B.clipId).toBe("asset-library");
  });

  it("queues a duplicate library clip next without adding a second row", () => {
    const initial = createInitialPlayerState(clips);
    const state = reducePlayerState(initial, {
      type: "queue-clip-next",
      clip: {
        assetId: "clip-c",
        durationSeconds: 6,
        id: "clip-c",
        source: "provider",
        src: "/clip-c.mp4",
        title: "Clip C",
      },
    });

    expect(state.playlist.map((clip) => clip.id)).toEqual([
      "clip-a",
      "clip-c",
      "clip-b",
    ]);
  });

  it("queues a batch after the active clip and skips duplicates", () => {
    const state = reducePlayerState(createInitialPlayerState(clips), {
      type: "queue-clips-next",
      clips: [
        clips[1],
        {
          assetId: "asset-library-one",
          durationSeconds: 40,
          id: "library-one",
          source: "provider",
          src: "/library-one.mp4",
          title: "Library One",
        },
        {
          assetId: "asset-library-two",
          durationSeconds: 45,
          id: "library-two",
          source: "provider",
          src: "/library-two.mp4",
          title: "Library Two",
        },
      ],
    });

    expect(state.playlist.map((clip) => clip.id).slice(0, 3)).toEqual([
      "clip-a",
      "library-one",
      "library-two",
    ]);
    expect(state.playlist.filter((clip) => clip.id === "clip-b")).toHaveLength(
      1,
    );
  });

  it("removes multiple clips from the runtime queue", () => {
    const state = createInitialPlayerState(clips);
    const removed = reducePlayerState(state, {
      type: "remove-clips",
      clipIds: ["clip-a", "clip-b"],
    });

    expect(removed.playlist.map((clip) => clip.id)).toEqual(["clip-c"]);
    expect(removed.selectedClipId).toBe("clip-c");
    expect(removed.layers.A.clipId).toBe("clip-c");
    expect(removed.layers.B.clipId).toBe("clip-c");
    expect(removed.controls.libraryStatus.readyCount).toBe(
      state.controls.libraryStatus.readyCount,
    );
  });

  it("does not queue another segment from the same asset", () => {
    const initial = createInitialPlayerState([
      {
        assetId: "asset-shared",
        durationSeconds: 45,
        id: "asset-shared:seg:one",
        segmentEndSeconds: 45,
        segmentId: "one",
        segmentStartSeconds: 0,
        source: "provider",
        src: "/asset-shared.mp4",
        title: "Shared Source · 0:00-0:45",
      },
      clips[1],
    ]);
    const state = reducePlayerState(initial, {
      type: "queue-clip-next",
      clip: {
        assetId: "asset-shared",
        durationSeconds: 45,
        id: "asset-shared:seg:two",
        segmentEndSeconds: 90,
        segmentId: "two",
        segmentStartSeconds: 45,
        source: "provider",
        src: "/asset-shared.mp4",
        title: "Shared Source · 0:45-1:30",
      },
    });

    expect(state.playlist.map((clip) => clip.id)).toEqual([
      "asset-shared:seg:one",
      "clip-b",
    ]);
  });

  it("merges track metadata when a duplicate clip is queued again", () => {
    const initial = createInitialPlayerState([
      {
        assetId: "asset-shared",
        durationSeconds: 8,
        id: "clip-existing",
        source: "provider",
        src: "/existing.mp4",
        title: "AI Club Clip",
        trackIds: ["spotify:track:old"],
      },
    ]);
    const state = reducePlayerState(initial, {
      type: "enqueue-clip",
      clip: {
        assetId: "asset-shared",
        contextText: "dark techno warehouse context",
        durationSeconds: 8,
        id: "clip-new",
        source: "provider",
        src: "/new.mp4",
        title: "AI Club Clip",
        trackIds: ["spotify:track:new"],
      },
    });

    expect(state.playlist).toHaveLength(1);
    expect(state.playlist[0]).toMatchObject({
      id: "clip-existing",
      contextText: "dark techno warehouse context",
      trackIds: ["spotify:track:old", "spotify:track:new"],
    });
  });

  it("repairs duplicate deck assignments during playlist refresh", () => {
    const initial = createInitialPlayerState(clips);
    const broken = {
      ...initial,
      activeLayer: "B" as const,
      selectedClipId: "clip-a",
      layers: {
        A: initial.layers.A,
        B: { ...initial.layers.B, clipId: "clip-a" },
      },
    };
    const refreshed = reducePlayerState(broken, {
      type: "replace-playlist",
      playlist: clips,
      libraryStatus: {
        activeSource: "library",
        discoveryStatus: "idle",
        duplicateCount: 0,
        errorCount: 0,
        networkRequired: false,
        readyCount: clips.length,
      },
    });

    expect(refreshed.layers.A.clipId).toBe("clip-a");
    expect(refreshed.layers.B.clipId).toBe("clip-b");
    expect(refreshed.activeLayer).toBe("A");
  });

  it("keeps one segment per asset during playlist refresh", () => {
    const initial = createInitialPlayerState(clips);
    const refreshed = reducePlayerState(initial, {
      type: "replace-playlist",
      playlist: [
        segmentClip("seg-a", 0, 45),
        segmentClip("seg-b", 60, 105),
        segmentClip("seg-c", 120, 165),
        segmentClip("seg-d", 180, 225),
      ],
      libraryStatus: {
        activeSource: "library",
        discoveryStatus: "idle",
        duplicateCount: 0,
        errorCount: 0,
        networkRequired: false,
        readyCount: 4,
      },
    });

    expect(refreshed.playlist.map((clip) => clip.id)).toEqual([
      "asset-long:seg:seg-a",
    ]);
  });

  it("ignores duplicate scheduler switches for the same beat", () => {
    const switched = reducePlayerState(
      createInitialPlayerState(clips),
      schedulerSwitchCommand({ beatIndex: 16 }),
    );
    const duplicate = reducePlayerState(
      switched,
      schedulerSwitchCommand({ beatIndex: 16 }),
    );

    expect(duplicate.selectedClipId).toBe(switched.selectedClipId);
    expect(duplicate.layers).toEqual(switched.layers);
    expect(duplicate.visual.switchCount).toBe(switched.visual.switchCount);
    expect(duplicate.logs[0].message).toContain("Ignored duplicate");
  });

  it("continues autoplay from a manually played playlist clip", () => {
    const ordered = numberedClips(6);
    const manuallyPlayed = reducePlayerState(
      createInitialPlayerState(ordered),
      {
        type: "play-clip",
        clipId: "clip-3",
      },
    );
    const switched = reducePlayerState(
      manuallyPlayed,
      schedulerSwitchCommand(),
    );

    expect(manuallyPlayed.selectedClipId).toBe("clip-3");
    expect(switched.selectedClipId).toBe("clip-4");
  });

  it("keeps scheduler switches in playlist order without track context", () => {
    const state = createInitialPlayerState([
      {
        durationSeconds: 8,
        id: "clip-active",
        source: "provider",
        src: "/clip-active.mp4",
        title: "Opening Clip",
      },
      {
        durationSeconds: 8,
        id: "clip-generic",
        source: "provider",
        src: "/clip-generic.mp4",
        title: "Generic Crowd Clip",
      },
      {
        durationSeconds: 8,
        id: "clip-match",
        qualityScore: 0.9,
        source: "provider",
        src: "/clip-match.mp4",
        tags: ["dark techno", "tunnel"],
        title: "Warehouse Tunnel",
      },
    ]);
    const switched = reducePlayerState(state, schedulerSwitchCommand());

    expect(switched.selectedClipId).toBe("clip-generic");
  });

  it("keeps scheduler order across disabled provider sources", () => {
    const state = createInitialPlayerState([
      {
        durationSeconds: 8,
        id: "local-a",
        providerId: "local-folder",
        source: "provider",
        src: "/local-a.mp4",
        title: "Local A",
      },
      {
        durationSeconds: 8,
        id: "pexels-a",
        providerId: "pexels",
        source: "provider",
        src: "/pexels-a.mp4",
        title: "Pexels A",
      },
      {
        durationSeconds: 8,
        id: "youtube-a",
        providerId: "youtube",
        source: "provider",
        src: "/youtube-a.mp4",
        title: "YouTube A",
      },
    ]);
    const switched = reducePlayerState(state, schedulerSwitchCommand());

    expect(
      state.controls.providers.find((item) => item.id === "pexels"),
    ).toMatchObject({ enabled: false });
    expect(switched.selectedClipId).toBe("pexels-a");
  });

  it("skips clips linked to another track during scheduler fallback", () => {
    const state = reducePlayerState(
      createInitialPlayerState([
        {
          durationSeconds: 8,
          id: "opener",
          source: "provider",
          src: "/opener.mp4",
          title: "Opening Clip",
        },
        {
          durationSeconds: 8,
          id: "stale-track-ai",
          providerId: "ai-google",
          source: "provider",
          src: "/stale-track-ai.mp4",
          title: "AI Old Track Reference",
          trackIds: ["spotify:track:old"],
        },
        {
          durationSeconds: 8,
          id: "fresh-fallback",
          source: "provider",
          src: "/fresh-fallback.mp4",
          title: "Fresh Fallback Clip",
        },
      ]),
      {
        type: "set-track-context",
        context: {
          id: "context-current",
          title: "Current Track",
          trackId: "spotify:track:current",
        },
      },
    );
    const switched = reducePlayerState(state, schedulerSwitchCommand());

    expect(switched.selectedClipId).toBe("fresh-fallback");
  });

  it("uses a current-track slot once without moving the playlist anchor", () => {
    const contextualClips: MediaClip[] = [
      {
        durationSeconds: 8,
        id: "opener",
        source: "provider",
        src: "/opener.mp4",
        title: "Opening Clip",
      },
      ...[1, 2, 3].map((index) => ({
        durationSeconds: 8,
        id: `filler-${index}`,
        source: "provider" as const,
        src: `/filler-${index}.mp4`,
        title: `Fresh Filler ${index}`,
      })),
      {
        durationSeconds: 8,
        id: "track-only",
        source: "provider",
        src: "/track-only.mp4",
        title: "Prepared Track Clip",
        trackIds: ["spotify:track:current"],
      },
    ];
    let state = reducePlayerState(createInitialPlayerState(contextualClips), {
      type: "set-track-context",
      context: {
        id: "context-current",
        title: "Current Track",
        trackId: "spotify:track:current",
      },
    });

    state = reducePlayerState(state, schedulerSwitchCommand({ beatIndex: 16 }));
    expect(state.selectedClipId).toBe("track-only");

    state = reducePlayerState(state, schedulerSwitchCommand({ beatIndex: 32 }));
    expect(state.selectedClipId).toBe("filler-1");

    state = reducePlayerState(state, schedulerSwitchCommand({ beatIndex: 48 }));
    expect(state.selectedClipId).toBe("filler-2");
    expect(state.playbackHistory.recentClipIds.slice(0, 3)).toEqual([
      "filler-2",
      "filler-1",
      "track-only",
    ]);
  });

  it("does not switch to an only remaining clip linked to another track", () => {
    const state = reducePlayerState(
      createInitialPlayerState([
        {
          durationSeconds: 8,
          id: "opener",
          source: "provider",
          src: "/opener.mp4",
          title: "Opening Clip",
        },
        {
          durationSeconds: 8,
          id: "stale-track-ai",
          providerId: "ai-google",
          source: "provider",
          src: "/stale-track-ai.mp4",
          title: "AI Old Track Reference",
          trackIds: ["spotify:track:old"],
        },
      ]),
      {
        type: "set-track-context",
        context: {
          id: "context-current",
          title: "Current Track",
          trackId: "spotify:track:current",
        },
      },
    );
    const switched = reducePlayerState(state, schedulerSwitchCommand());

    expect(switched.selectedClipId).toBe("opener");
    expect(switched.visual.switchCount).toBe(0);
    expect(switched.logs[0].message).toContain("No fresh playable");
  });

  it("does not let generic provider track links disrupt playlist order", () => {
    const state = reducePlayerState(
      createInitialPlayerState([
        {
          durationSeconds: 8,
          id: "opener",
          source: "provider",
          src: "/opener.mp4",
          title: "Opening Clip",
        },
        {
          durationSeconds: 8,
          id: "youtube-linked",
          providerId: "youtube",
          source: "provider",
          src: "/youtube-linked.mp4",
          title: "YouTube Linked Generic Clip",
          trackIds: ["spotify:track:old"],
        },
        {
          durationSeconds: 8,
          id: "fresh-fallback",
          source: "provider",
          src: "/fresh-fallback.mp4",
          title: "Fresh Fallback Clip",
        },
      ]),
      {
        type: "set-track-context",
        context: {
          id: "context-current",
          title: "Current Track",
          trackId: "spotify:track:current",
        },
      },
    );
    const switched = reducePlayerState(state, schedulerSwitchCommand());

    expect(switched.selectedClipId).toBe("youtube-linked");
  });

  it("lets shuffle scheduler switches prefer clips matching the track context", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.1);
    const contextualClips: MediaClip[] = [
      {
        durationSeconds: 8,
        id: "clip-active",
        source: "provider",
        src: "/clip-active.mp4",
        title: "Opening Clip",
      },
      {
        durationSeconds: 8,
        id: "clip-generic-preloaded",
        source: "provider",
        src: "/clip-generic-preloaded.mp4",
        title: "Preloaded Crowd Clip",
      },
      {
        durationSeconds: 8,
        id: "clip-generic",
        source: "provider",
        src: "/clip-generic.mp4",
        title: "Fresh Generic Crowd Clip",
      },
      {
        durationSeconds: 8,
        id: "clip-low-quality-match",
        qualityScore: 0.2,
        source: "provider",
        src: "/clip-low-quality-match.mp4",
        tags: ["dark techno", "tunnel"],
        title: "Low Quality Warehouse Tunnel",
      },
      {
        durationSeconds: 8,
        id: "clip-match",
        qualityScore: 0.9,
        source: "provider",
        src: "/clip-match.mp4",
        tags: ["dark techno", "tunnel"],
        title: "Warehouse Tunnel",
      },
    ];
    const contextual = reducePlayerState(
      createInitialPlayerState(contextualClips),
      {
        type: "set-track-context",
        context: {
          id: "context-one",
          title: "Tunnel",
          bpm: 128.4,
          genre: "Dark Techno",
          searchTerm: "dark techno tunnel",
        },
      },
    );
    const manualNext = reducePlayerState(contextual, { type: "next" });
    const shuffled = reducePlayerState(contextual, {
      type: "set-scheduler-settings",
      settings: { shuffle: true },
    });
    try {
      const schedulerNext = reducePlayerState(
        shuffled,
        schedulerSwitchCommand(),
      );

      expect(manualNext.selectedClipId).toBe("clip-generic");
      expect(schedulerNext.selectedClipId).toBe("clip-match");
    } finally {
      random.mockRestore();
    }
  });

  it("does not force a current-track clip on every shuffle switch", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.26);
    const contextualClips: MediaClip[] = [
      {
        durationSeconds: 8,
        id: "clip-active",
        source: "provider",
        src: "/clip-active.mp4",
        title: "Opening Clip",
      },
      {
        durationSeconds: 8,
        id: "clip-generic-preloaded",
        source: "provider",
        src: "/clip-generic-preloaded.mp4",
        title: "Preloaded Crowd Clip",
      },
      {
        durationSeconds: 8,
        id: "clip-generic",
        source: "provider",
        src: "/clip-generic.mp4",
        title: "Fresh Generic Crowd Clip",
      },
      {
        durationSeconds: 8,
        id: "track-match",
        source: "provider",
        src: "/track-match.mp4",
        title: "Prepared Current Track Clip",
        trackIds: ["spotify:track:current"],
      },
    ];
    const contextual = reducePlayerState(
      createInitialPlayerState(contextualClips),
      {
        type: "set-track-context",
        context: {
          id: "context-current",
          title: "Current Track",
          trackId: "spotify:track:current",
        },
      },
    );
    const shuffled = reducePlayerState(contextual, {
      type: "set-scheduler-settings",
      settings: { shuffle: true },
    });

    try {
      const firstSwitch = reducePlayerState(
        shuffled,
        schedulerSwitchCommand({ beatIndex: 16 }),
      );
      const secondSwitch = reducePlayerState(
        firstSwitch,
        schedulerSwitchCommand({ beatIndex: 32 }),
      );

      expect(firstSwitch.selectedClipId).toBe("track-match");
      expect(secondSwitch.selectedClipId).toBe("clip-generic-preloaded");
    } finally {
      random.mockRestore();
    }
  });

  it("keeps shuffle away from a wider recently played window", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    const playlist = numberedClips(100);
    const recentClipIds = playlist.slice(0, 60).map((clip) => clip.id);
    const recentAssetIds = playlist
      .slice(0, 60)
      .map((clip) => clip.assetId)
      .filter((assetId): assetId is string => Boolean(assetId));
    const shuffled = reducePlayerState(
      {
        ...createInitialPlayerState(playlist),
        playbackHistory: { recentAssetIds, recentClipIds },
      },
      {
        type: "set-scheduler-settings",
        settings: { shuffle: true },
      },
    );

    try {
      const switched = reducePlayerState(shuffled, schedulerSwitchCommand());

      expect(switched.selectedClipId).toBe("clip-60");
    } finally {
      random.mockRestore();
    }
  });

  it("uses the least recently played clip after shuffle has seen the full playlist", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    const playlist = numberedClips(96);
    const recentClipIds = playlist.map((clip) => clip.id);
    const recentAssetIds = playlist
      .map((clip) => clip.assetId)
      .filter((assetId): assetId is string => Boolean(assetId));
    const shuffled = reducePlayerState(
      {
        ...createInitialPlayerState(playlist),
        playbackHistory: { recentAssetIds, recentClipIds },
      },
      {
        type: "set-scheduler-settings",
        settings: { shuffle: true },
      },
    );

    try {
      const switched = reducePlayerState(shuffled, schedulerSwitchCommand());

      expect(switched.selectedClipId).toBe("clip-95");
    } finally {
      random.mockRestore();
    }
  });

  it("keeps preferring fresh context matches before generic shuffle clips", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.1);
    const contextualClips: MediaClip[] = [
      {
        durationSeconds: 8,
        id: "opener",
        source: "provider",
        src: "/opener.mp4",
        title: "Opening Clip",
      },
      {
        durationSeconds: 8,
        id: "generic",
        source: "provider",
        src: "/generic.mp4",
        title: "Generic Clip",
      },
      ...[1, 2, 3, 4].map((index) => ({
        assetId: `asset-match-${index}`,
        contextText: "dark techno warehouse 128 BPM",
        durationSeconds: 8,
        id: `match-${index}`,
        qualityScore: 1 - index * 0.05,
        source: "provider" as const,
        src: `/match-${index}.mp4`,
        title: `Dark Techno Match ${index}`,
      })),
    ];
    let state = reducePlayerState(
      reducePlayerState(createInitialPlayerState(contextualClips), {
        type: "set-track-context",
        context: {
          bpm: 128,
          genre: "Dark Techno",
          id: "context-one",
          searchTerm: "dark techno warehouse",
          title: "Warehouse",
        },
      }),
      {
        type: "set-scheduler-settings",
        settings: { shuffle: true },
      },
    );

    try {
      state = reducePlayerState(
        state,
        schedulerSwitchCommand({ beatIndex: 16 }),
      );
      expect(state.selectedClipId).toBe("match-1");

      state = reducePlayerState(
        state,
        schedulerSwitchCommand({ beatIndex: 32 }),
      );
      expect(state.selectedClipId).toBe("match-2");
      expect(state.playbackHistory.recentClipIds.slice(0, 2)).toEqual([
        "match-2",
        "match-1",
      ]);
    } finally {
      random.mockRestore();
    }
  });
});

function schedulerSwitchCommand(
  patch: Partial<ReturnType<typeof schedulerSwitchCommandShape>> = {},
) {
  return { ...schedulerSwitchCommandShape(), ...patch };
}

function schedulerSwitchCommandShape() {
  return {
    type: "scheduler-switch" as const,
    beatIndex: 16,
    crossfadeMs: 484,
    frame: {
      atMs: 1000,
      mode: "locked" as const,
      bpm: 124,
      beatIndex: 16,
      phase: 0,
      confidence: 0.95,
      uniforms: {
        low: 0.6,
        mid: 0.4,
        high: 0.2,
        energy: 0.5,
        pulse: 0.7,
        flash: 0.08,
        bloom: 0.3,
        contrast: 1.05,
        saturation: 1.1,
        hueRotateDeg: 12,
      },
    },
    nextSwitchBeat: 32,
    playbackRates: { A: 1, B: 1 },
    reason: "test",
  };
}
