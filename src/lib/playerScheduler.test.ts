import { describe, expect, it, vi } from "vitest";
import { demoClips } from "../data/demoClips";
import {
  createInitialPlayerState,
  type MediaClip,
  reducePlayerState,
} from "./player";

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

describe("player scheduler state machine", () => {
  it("restarts the scheduler window after manually playing a clip", () => {
    const state = {
      ...createInitialPlayerState(demoClips),
      visual: {
        ...createInitialPlayerState(demoClips).visual,
        frame: {
          ...createInitialPlayerState(demoClips).visual.frame,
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
      clipId: "fractal-c",
    });

    expect(played.visual.lastSwitchBeat).toBe(120);
    expect(played.visual.nextSwitchBeat).toBe(136);
  });

  it("restarts the scheduler window after manual next and deck loads", () => {
    const initial = createInitialPlayerState(demoClips);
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
      clipId: "fractal-c",
    });

    expect(next.visual.lastSwitchBeat).toBe(120);
    expect(next.visual.nextSwitchBeat).toBe(136);
    expect(assigned.visual.lastSwitchBeat).toBe(120);
    expect(assigned.visual.nextSwitchBeat).toBe(136);
  });

  it("resets stale scheduler windows when the beat epoch restarts", () => {
    const initial = createInitialPlayerState(demoClips);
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

  it("moves backward through playable clips", () => {
    const state = createInitialPlayerState(demoClips);
    const previous = reducePlayerState(state, { type: "previous" });

    expect(previous.activeLayer).toBe("B");
    expect(previous.layers.B.clipId).toBe("fractal-c");
    expect(previous.selectedClipId).toBe("fractal-c");
  });

  it("clamps crossfade values and derives the active layer", () => {
    const state = createInitialPlayerState(demoClips);

    expect(
      reducePlayerState(state, { type: "set-crossfade", value: -1 }).crossfade,
    ).toBe(0);
    expect(
      reducePlayerState(state, { type: "set-crossfade", value: 2 }).crossfade,
    ).toBe(1);
    expect(
      reducePlayerState(state, { type: "set-crossfade", value: 0.75 })
        .activeLayer,
    ).toBe("B");
  });

  it("records layer media errors without changing other layers", () => {
    const state = createInitialPlayerState(demoClips);
    const errored = reducePlayerState(state, {
      type: "mark-layer-error",
      layer: "B",
      message: "Media failed to load",
    });

    expect(errored.layers.B.status).toBe("error");
    expect(errored.layers.A.status).toBe("ready");
    expect(errored.logs[0].level).toBe("error");
  });

  it("updates scheduler settings and applies quantized scheduler switches", () => {
    const state = createInitialPlayerState(demoClips);
    const configured = reducePlayerState(state, {
      type: "set-scheduler-settings",
      settings: {
        intervalBeats: 16,
        effectIntensity: 0.25,
      },
    });
    const switched = reducePlayerState(configured, {
      type: "scheduler-switch",
      beatIndex: 16,
      crossfadeMs: 484,
      frame: {
        atMs: 1000,
        mode: "locked",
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
          hueRotateDeg: 2,
        },
      },
      nextSwitchBeat: 32,
      playbackRates: { A: 1.02, B: 1.02 },
      reason: "Quantized 16-beat switch.",
    });

    expect(configured.visual.settings.intervalBeats).toBe(16);
    expect(configured.visual.settings.effectIntensity).toBe(0.25);
    expect(switched.activeLayer).toBe("B");
    expect(switched.visual.lastSwitchBeat).toBe(16);
    expect(switched.visual.nextSwitchBeat).toBe(32);
    expect(switched.visual.crossfadeMs).toBe(484);
    expect(switched.visual.frame.uniforms.pulse).toBe(0.7);
    expect(switched.logs[0].message).toContain("Scheduler switched");
  });

  it("ignores duplicate scheduler switches for the same beat", () => {
    const switched = reducePlayerState(
      createInitialPlayerState(demoClips),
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

  it("skips clips linked to another track during scheduler fallback", () => {
    const clips: MediaClip[] = [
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
    ];
    const state = reducePlayerState(createInitialPlayerState(clips), {
      type: "set-track-context",
      context: {
        id: "context-current",
        title: "Current Track",
        trackId: "spotify:track:current",
      },
    });
    const switched = reducePlayerState(state, schedulerSwitchCommand());

    expect(switched.selectedClipId).toBe("fresh-fallback");
  });

  it("does not switch to an only remaining clip linked to another track", () => {
    const clips: MediaClip[] = [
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
    ];
    const state = reducePlayerState(createInitialPlayerState(clips), {
      type: "set-track-context",
      context: {
        id: "context-current",
        title: "Current Track",
        trackId: "spotify:track:current",
      },
    });
    const switched = reducePlayerState(state, schedulerSwitchCommand());

    expect(switched.selectedClipId).toBe("opener");
    expect(switched.visual.switchCount).toBe(0);
    expect(switched.logs[0].message).toContain("could not find");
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

  it("prefers context-matching clips only for shuffle scheduler switches", () => {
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

      expect(manualNext.selectedClipId).toBe("clip-generic-preloaded");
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

  it("shuffles manual next without forcing current-track clips", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    const clips: MediaClip[] = [
      {
        durationSeconds: 8,
        id: "clip-active",
        source: "provider",
        src: "/clip-active.mp4",
        title: "Opening Clip",
      },
      {
        durationSeconds: 8,
        id: "track-preloaded",
        source: "provider",
        src: "/track-preloaded.mp4",
        title: "Track Clip Preloaded",
        trackIds: ["spotify:track:current"],
      },
      {
        durationSeconds: 8,
        id: "clip-generic",
        source: "provider",
        src: "/clip-generic.mp4",
        title: "Generic Clip",
      },
      {
        durationSeconds: 8,
        id: "track-a",
        source: "provider",
        src: "/track-a.mp4",
        title: "Track Clip A",
        trackIds: ["spotify:track:current"],
      },
      {
        durationSeconds: 8,
        id: "track-b",
        source: "provider",
        src: "/track-b.mp4",
        title: "Track Clip B",
        trackIds: ["spotify:track:current"],
      },
    ];

    try {
      const state = reducePlayerState(createInitialPlayerState(clips), {
        type: "set-track-context",
        context: {
          id: "context-current",
          title: "Current Track",
          trackId: "spotify:track:current",
        },
      });
      const shuffled = reducePlayerState(
        reducePlayerState(state, {
          type: "set-scheduler-settings",
          settings: { shuffle: true },
        }),
        { type: "next" },
      );

      expect(shuffled.selectedClipId).toBe("clip-generic");
    } finally {
      random.mockRestore();
    }
  });

  it("rearms the scheduler when the active track context changes", () => {
    const initial = createInitialPlayerState(demoClips);
    const context = {
      id: "context-one",
      title: "Warehouse Pulse",
      trackId: "track-one",
    };
    const changed = reducePlayerState(initial, {
      type: "set-track-context",
      context,
    });
    const unchanged = reducePlayerState(changed, {
      type: "set-track-context",
      context,
    });

    expect(initial.visual.nextSwitchBeat).toBe(128);
    expect(changed.visual.nextSwitchBeat).toBe(16);
    expect(unchanged.visual.nextSwitchBeat).toBe(16);
  });

  it("avoids returning to another segment of the recently loaded asset", () => {
    const contextualClips: MediaClip[] = [
      {
        assetId: "asset-a",
        durationSeconds: 8,
        id: "asset-a-main",
        source: "provider",
        src: "/asset-a-main.mp4",
        title: "Opening Techno Clip",
      },
      {
        assetId: "asset-a",
        durationSeconds: 8,
        id: "asset-a-segment",
        qualityScore: 1,
        source: "provider",
        src: "/asset-a-segment.mp4",
        title: "Dark Techno Segment",
      },
      {
        assetId: "asset-b",
        contextText: "dark techno warehouse 128 BPM",
        durationSeconds: 8,
        id: "asset-b",
        qualityScore: 0.4,
        source: "provider",
        src: "/asset-b.mp4",
        title: "Fresh Dark Techno Clip",
      },
    ];
    const contextual = reducePlayerState(
      createInitialPlayerState(contextualClips),
      {
        type: "set-track-context",
        context: {
          bpm: 128,
          genre: "Dark Techno",
          id: "context-one",
          searchTerm: "dark techno warehouse",
          title: "Warehouse",
        },
      },
    );
    const schedulerNext = reducePlayerState(
      contextual,
      schedulerSwitchCommand(),
    );

    expect(schedulerNext.selectedClipId).toBe("asset-b");
  });

  it("plays every short clip once before looping any clip", () => {
    const clips = numberedClips(12);
    let state = createInitialPlayerState(clips);
    const selected = new Set([state.selectedClipId]);

    for (let index = 1; index < clips.length; index += 1) {
      state = reducePlayerState(
        state,
        schedulerSwitchCommand({ beatIndex: index * 16 }),
      );
      expect(selected.has(state.selectedClipId)).toBe(false);
      selected.add(state.selectedClipId);
    }

    expect(selected.size).toBe(clips.length);
    expect(state.visual.settings.maxClipLoops).toBe(1);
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

    for (const beatIndex of [16, 32, 48]) {
      state = reducePlayerState(state, schedulerSwitchCommand({ beatIndex }));
    }

    expect(state.selectedClipId).toBe("filler-2");
    expect(state.playbackHistory.recentClipIds.slice(0, 3)).toEqual([
      "filler-2",
      "filler-1",
      "track-only",
    ]);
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

  it("keeps repeated scheduler switches bounded and skips diagnostics", () => {
    let state = createInitialPlayerState(demoClips);

    for (let beatIndex = 8; beatIndex <= 160; beatIndex += 8) {
      state = reducePlayerState(state, {
        type: "scheduler-switch",
        beatIndex,
        crossfadeMs: 484,
        frame: {
          atMs: beatIndex * 484,
          mode: "locked",
          bpm: 124,
          beatIndex,
          phase: 0,
          confidence: 0.95,
          uniforms: {
            low: 0.42,
            mid: 0.32,
            high: 0.18,
            energy: 0.5,
            pulse: 0.62,
            flash: 0.06,
            bloom: 0.24,
            contrast: 1.04,
            saturation: 1.09,
            hueRotateDeg: 1.4,
          },
        },
        nextSwitchBeat: beatIndex + 8,
        playbackRates: { A: 1.01, B: 1.01 },
        reason: "Quantized 8-beat switch.",
      });

      const selectedClip = state.playlist.find(
        (clip) => clip.id === state.selectedClipId,
      );

      expect(selectedClip?.source).not.toBe("diagnostic");
      expect(state.visual.layerPlaybackRates.A).toBeGreaterThanOrEqual(0.82);
      expect(state.visual.layerPlaybackRates.A).toBeLessThanOrEqual(1.18);
      expect(state.visual.layerPlaybackRates.B).toBeGreaterThanOrEqual(0.82);
      expect(state.visual.layerPlaybackRates.B).toBeLessThanOrEqual(1.18);
    }

    expect(state.visual.switchCount).toBe(20);
    expect(state.visual.lastSwitchBeat).toBe(160);
    expect(state.logs.length).toBeLessThanOrEqual(16);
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
