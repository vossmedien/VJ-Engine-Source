import { describe, expect, it } from "vitest";
import { demoClips } from "../data/demoClips";
import {
  activeClipForLayer,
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

describe("player state machine", () => {
  it("initializes two video layers from the demo playlist", () => {
    const state = createInitialPlayerState(demoClips);

    expect(state.layers.A.clipId).toBe("neon-grid-a");
    expect(state.layers.B.clipId).toBe("color-bars-b");
    expect(state.playing).toBe(true);
    expect(state.activeLayer).toBe("A");
    expect(state.visual.settings.intervalBeats).toBe(128);
    expect(state.visual.layerPlaybackRates.A).toBe(1);
    expect(state.controls.style).toBe("techno");
    expect(state.controls.providers[0].id).toBe("local-folder");
  });

  it("assigns known clips and rejects unknown clip ids", () => {
    const state = createInitialPlayerState(demoClips);
    const assigned = reducePlayerState(state, {
      type: "assign-layer",
      layer: "A",
      clipId: "fractal-c",
    });
    const rejected = reducePlayerState(assigned, {
      type: "assign-layer",
      layer: "A",
      clipId: "does-not-exist",
    });

    expect(activeClipForLayer(assigned, "A")?.title).toBe("Fractal C");
    expect(rejected.layers.A.clipId).toBe("fractal-c");
    expect(rejected.logs[0].level).toBe("warn");
  });

  it("continues playback from a clip assigned to a deck", () => {
    const state = createInitialPlayerState(demoClips);
    const assigned = reducePlayerState(state, {
      type: "assign-layer",
      layer: "B",
      clipId: "color-bars-b",
    });
    const next = reducePlayerState(assigned, { type: "next" });

    expect(assigned.playing).toBe(true);
    expect(assigned.activeLayer).toBe("B");
    expect(assigned.crossfade).toBe(1);
    expect(assigned.selectedClipId).toBe("color-bars-b");
    expect(next.selectedClipId).toBe("fractal-c");
    expect(next.activeLayer).toBe("A");
    expect(next.layers.A.clipId).toBe("fractal-c");
  });

  it("advances clips onto the inactive layer and updates crossfade", () => {
    const state = createInitialPlayerState(demoClips);
    const next = reducePlayerState(state, { type: "next" });

    expect(next.activeLayer).toBe("B");
    expect(next.crossfade).toBe(1);
    expect(next.layers.B.clipId).toBe("color-bars-b");
  });

  it("skips recent assets for automatic loop-limit advances", () => {
    const state = createInitialPlayerState([
      { ...demoClips[0], assetId: "asset-a", id: "clip-a" },
      { ...demoClips[1], assetId: "asset-b", id: "clip-b" },
      { ...demoClips[2], assetId: "asset-c", id: "clip-c" },
      {
        ...demoClips[2],
        assetId: "asset-d",
        id: "clip-d",
        title: "Fresh Clip",
      },
    ]);
    const next = reducePlayerState(
      {
        ...state,
        playbackHistory: {
          recentAssetIds: ["asset-a", "asset-c"],
          recentClipIds: ["clip-a", "clip-c"],
        },
      },
      { type: "loop-limit-next" },
    );

    expect(next.selectedClipId).toBe("clip-d");
    expect(next.layers.B.clipId).toBe("clip-d");
  });

  it("plays a requested clip on the inactive layer immediately", () => {
    const state = createInitialPlayerState(demoClips);
    const played = reducePlayerState(state, {
      type: "play-clip",
      clipId: "fractal-c",
    });

    expect(played.playing).toBe(true);
    expect(played.activeLayer).toBe("B");
    expect(played.crossfade).toBe(1);
    expect(played.selectedClipId).toBe("fractal-c");
    expect(played.layers.B.clipId).toBe("fractal-c");
  });

  it("plays a library-only clip by adding it to the queue first", () => {
    const state = createInitialPlayerState(demoClips);
    const played = reducePlayerState(state, {
      type: "play-library-clip",
      clip: {
        assetId: "asset-library-only",
        durationSeconds: 90,
        id: "asset-library-only",
        providerId: "youtube",
        source: "provider",
        src: "library-only.mp4",
        title: "Library Only Club Crowd",
      },
    });

    expect(played.playlist.map((clip) => clip.id)).toContain(
      "asset-library-only",
    );
    expect(played.selectedClipId).toBe("asset-library-only");
    expect(played.layers.B.clipId).toBe("asset-library-only");
    expect(played.playing).toBe(true);
  });

  it("queues selected library clips as one deduped block", () => {
    const queued = reducePlayerState(createInitialPlayerState(demoClips), {
      type: "queue-clips-next",
      clips: [
        demoClips[1],
        {
          assetId: "asset-batch-one",
          durationSeconds: 80,
          id: "asset-batch-one",
          source: "provider",
          src: "/asset-batch-one.mp4",
          title: "Batch One",
        },
        {
          assetId: "asset-batch-two",
          durationSeconds: 90,
          id: "asset-batch-two",
          source: "provider",
          src: "/asset-batch-two.mp4",
          title: "Batch Two",
        },
      ],
    });

    expect(queued.playlist.map((clip) => clip.id).slice(0, 3)).toEqual([
      "neon-grid-a",
      "asset-batch-one",
      "asset-batch-two",
    ]);
    expect(
      queued.playlist.filter((clip) => clip.id === "color-bars-b"),
    ).toHaveLength(1);
  });

  it("removes queued clips without changing library ready counts", () => {
    const initial = createInitialPlayerState(numberedClips(4));
    const single = reducePlayerState(initial, {
      type: "remove-clip",
      clipId: "clip-1",
    });
    const batch = reducePlayerState(single, {
      type: "remove-clips",
      clipIds: ["clip-2", "clip-3"],
    });

    expect(single.controls.libraryStatus.readyCount).toBe(4);
    expect(batch.controls.libraryStatus.readyCount).toBe(4);
    expect(batch.playlist.map((clip) => clip.id)).toEqual(["clip-0"]);
  });

  it("queues an existing library clip next without duplicating it", () => {
    const initial = createInitialPlayerState(demoClips);
    const state = reducePlayerState(initial, {
      type: "replace-playlist",
      playlist: [
        {
          assetId: "asset-a",
          durationSeconds: 60,
          id: "asset-a",
          providerId: "youtube",
          source: "provider",
          src: "a.mp4",
          title: "Warehouse Crowd Dance",
        },
        {
          assetId: "asset-b",
          durationSeconds: 60,
          id: "asset-b",
          providerId: "youtube",
          source: "provider",
          src: "b.mp4",
          title: "Rave Tunnel People",
        },
        {
          assetId: "asset-c",
          durationSeconds: 60,
          id: "asset-c",
          providerId: "youtube",
          source: "provider",
          src: "c.mp4",
          title: "Industrial Club Movement",
        },
      ],
      libraryStatus: {
        activeSource: "library",
        discoveryStatus: "idle",
        duplicateCount: 0,
        errorCount: 0,
        networkRequired: false,
        readyCount: 3,
      },
    });
    const queued = reducePlayerState(state, {
      type: "queue-clip-next",
      clip: {
        assetId: "asset-c",
        durationSeconds: 60,
        id: "asset-c-duplicate-view",
        providerId: "youtube",
        source: "provider",
        src: "c.mp4",
        title: "Industrial Club Movement",
      },
    });

    expect(queued.playlist.map((clip) => clip.id)).toEqual([
      "asset-a",
      "asset-c",
      "asset-b",
    ]);
  });

  it("applies remote operator controls through the player reducer", () => {
    const state = createInitialPlayerState(demoClips);
    const styled = reducePlayerState(state, {
      type: "set-style",
      style: "laser",
    });
    const blackout = reducePlayerState(styled, {
      type: "set-blackout",
      enabled: true,
    });
    const energized = reducePlayerState(blackout, {
      type: "set-energy",
      value: 0.84,
    });
    const sensitive = reducePlayerState(energized, {
      type: "set-sensitivity",
      value: 0.44,
    });
    const providerToggled = reducePlayerState(sensitive, {
      type: "set-provider-enabled",
      providerId: "youtube",
      enabled: true,
    });

    expect(providerToggled.controls.style).toBe("laser");
    expect(providerToggled.controls.blackout).toBe(true);
    expect(providerToggled.controls.energy).toBe(0.84);
    expect(providerToggled.visual.settings.effectIntensity).toBe(0.84);
    expect(providerToggled.controls.sensitivity).toBe(0.44);
    expect(providerToggled.visual.settings.sensitivity).toBe(0.44);
    expect(
      providerToggled.controls.providers.find(
        (provider) => provider.id === "youtube",
      )?.enabled,
    ).toBe(true);
  });

  it("uses provider toggles when advancing through curated clips", () => {
    const state = reducePlayerState(createInitialPlayerState(demoClips), {
      type: "replace-playlist",
      playlist: [
        {
          id: "local-a",
          title: "Local A",
          src: "local-a.mp4",
          durationSeconds: 30,
          source: "provider",
          providerId: "local-folder",
        },
        {
          id: "youtube-a",
          title: "YouTube A",
          src: "youtube-a.mp4",
          durationSeconds: 90,
          source: "provider",
          providerId: "youtube",
        },
      ],
      libraryStatus: {
        readyCount: 2,
        duplicateCount: 0,
        errorCount: 0,
        networkRequired: false,
        discoveryStatus: "idle",
        activeSource: "library",
      },
    });
    const youtubeEnabled = reducePlayerState(state, {
      type: "set-provider-enabled",
      providerId: "youtube",
      enabled: true,
    });
    const localDisabled = reducePlayerState(youtubeEnabled, {
      type: "set-provider-enabled",
      providerId: "local-folder",
      enabled: false,
    });
    const next = reducePlayerState(localDisabled, { type: "next" });

    expect(next.selectedClipId).toBe("youtube-a");
  });

  it("repairs duplicate deck assignments during playlist refresh", () => {
    const initial = createInitialPlayerState(demoClips);
    const broken = {
      ...initial,
      activeLayer: "B" as const,
      selectedClipId: "neon-grid-a",
      layers: {
        A: initial.layers.A,
        B: { ...initial.layers.B, clipId: "neon-grid-a" },
      },
    };
    const refreshed = reducePlayerState(broken, {
      type: "replace-playlist",
      playlist: demoClips,
      libraryStatus: {
        activeSource: "library",
        discoveryStatus: "idle",
        duplicateCount: 0,
        errorCount: 0,
        networkRequired: false,
        readyCount: demoClips.length,
      },
    });

    expect(refreshed.layers.A.clipId).toBe("neon-grid-a");
    expect(refreshed.layers.B.clipId).toBe("color-bars-b");
    expect(refreshed.activeLayer).toBe("A");
  });

  it("manual next still walks through visible clips with disabled providers", () => {
    const state = reducePlayerState(createInitialPlayerState(demoClips), {
      type: "replace-playlist",
      playlist: [
        {
          id: "ai-a",
          title: "AI A",
          src: "ai-a.mp4",
          durationSeconds: 8,
          source: "provider",
          providerId: "ai-google",
        },
        {
          id: "youtube-a",
          title: "YouTube A",
          src: "youtube-a.mp4",
          durationSeconds: 90,
          source: "provider",
          providerId: "youtube",
        },
      ],
      libraryStatus: {
        readyCount: 2,
        duplicateCount: 0,
        errorCount: 0,
        networkRequired: false,
        discoveryStatus: "idle",
        activeSource: "library",
      },
    });
    const next = reducePlayerState(state, { type: "next" });

    expect(
      state.controls.providers.find((item) => item.id === "youtube"),
    ).toMatchObject({ enabled: false });
    expect(next.selectedClipId).toBe("youtube-a");
  });

  it("bans the current clip and skips it on future remote switches", () => {
    const state = createInitialPlayerState(demoClips);
    const banned = reducePlayerState(state, { type: "ban-current-clip" });
    const next = reducePlayerState(banned, { type: "next" });

    expect(banned.controls.bannedClipIds).toContain("neon-grid-a");
    expect(banned.selectedClipId).toBe("color-bars-b");
    expect(next.selectedClipId).toBe("fractal-c");
  });

  it("removes a clip from the runtime queue without deleting other assets", () => {
    const state = createInitialPlayerState(demoClips);
    const removed = reducePlayerState(state, {
      type: "remove-clip",
      clipId: "color-bars-b",
    });

    expect(removed.playlist.some((clip) => clip.id === "color-bars-b")).toBe(
      false,
    );
    expect(removed.playlist.length).toBe(state.playlist.length - 1);
    expect(removed.layers.B.clipId).not.toBe("color-bars-b");
    expect(removed.controls.libraryStatus.readyCount).toBe(
      state.controls.libraryStatus.readyCount,
    );
  });

  it("removes multiple clips from the runtime queue", () => {
    const state = createInitialPlayerState(demoClips);
    const removed = reducePlayerState(state, {
      type: "remove-clips",
      clipIds: ["neon-grid-a", "color-bars-b"],
    });

    expect(removed.playlist.map((clip) => clip.id)).toEqual([
      "fractal-c",
      "invalid-diagnostic",
    ]);
    expect(removed.selectedClipId).toBe("fractal-c");
    expect(removed.layers.A.clipId).toBe("fractal-c");
    expect(removed.layers.B.clipId).toBe("fractal-c");
    expect(removed.controls.libraryStatus.readyCount).toBe(
      state.controls.libraryStatus.readyCount,
    );
  });

  it("reorders queued clips without changing the active layer", () => {
    const state = reducePlayerState(createInitialPlayerState(demoClips), {
      type: "play-clip",
      clipId: "fractal-c",
    });
    const reordered = reducePlayerState(state, {
      type: "reorder-playlist",
      clipId: "fractal-c",
      beforeClipId: "neon-grid-a",
    });

    expect(reordered.playlist.map((clip) => clip.id)).toEqual([
      "fractal-c",
      "neon-grid-a",
      "color-bars-b",
      "invalid-diagnostic",
    ]);
    expect(reordered.activeLayer).toBe("B");
    expect(reordered.layers.B.clipId).toBe("fractal-c");
    expect(reordered.selectedClipId).toBe("fractal-c");
  });

  it("moves queued clips to the end", () => {
    const state = createInitialPlayerState(demoClips);
    const reordered = reducePlayerState(state, {
      type: "reorder-playlist",
      clipId: "neon-grid-a",
      beforeClipId: null,
    });

    expect(reordered.playlist.map((clip) => clip.id)).toEqual([
      "color-bars-b",
      "fractal-c",
      "invalid-diagnostic",
      "neon-grid-a",
    ]);
  });

  it("replaces demo clips with a curated library playlist", () => {
    const state = reducePlayerState(createInitialPlayerState(demoClips), {
      type: "ban-current-clip",
    });
    const replaced = reducePlayerState(state, {
      type: "replace-playlist",
      playlist: [
        {
          id: "asset-a",
          title: "Library Tunnel",
          src: "http://127.0.0.1:5188/api/media/assets/asset-a/proxy",
          durationSeconds: 12,
          source: "provider",
          providerId: "youtube",
          assetId: "asset-a",
          qualityScore: 0.82,
        },
        {
          id: "asset-b",
          title: "Library Laser",
          src: "http://127.0.0.1:5188/api/media/assets/asset-b/proxy",
          durationSeconds: 9,
          source: "provider",
          providerId: "pexels",
          assetId: "asset-b",
          qualityScore: 0.76,
        },
      ],
      libraryStatus: {
        readyCount: 2,
        duplicateCount: 1,
        errorCount: 0,
        networkRequired: false,
        discoveryStatus: "idle",
        activeSource: "library",
      },
    });

    expect(replaced.selectedClipId).toBe("asset-a");
    expect(replaced.layers.A.clipId).toBe("asset-a");
    expect(replaced.layers.B.clipId).toBe("asset-b");
    expect(replaced.controls.bannedClipIds).toEqual([]);
    expect(replaced.controls.libraryStatus.activeSource).toBe("library");
    expect(replaced.logs[0].message).toContain("library");
  });

  it("deduplicates replaced playlists by asset and normalized title", () => {
    const state = createInitialPlayerState(demoClips);
    const replaced = reducePlayerState(state, {
      type: "replace-playlist",
      playlist: [
        {
          assetId: "asset-a",
          durationSeconds: 8,
          id: "asset-a:seg:0000",
          providerId: "youtube",
          source: "provider",
          src: "asset-a.mp4",
          title: "Gabber sesh with security guard · 0:00-0:08",
        },
        {
          assetId: "asset-a",
          durationSeconds: 8,
          id: "asset-a:seg:0001",
          providerId: "youtube",
          source: "provider",
          src: "asset-a.mp4",
          title: "Gabber sesh with security guard · 0:08-0:16",
        },
        {
          assetId: "asset-b",
          durationSeconds: 8,
          id: "asset-b",
          providerId: "ai-google",
          source: "provider",
          src: "asset-b.mp4",
          title: "AI Crowd in einem Club. Style: photorealistic footage.",
        },
        {
          assetId: "asset-c",
          durationSeconds: 8,
          id: "asset-c",
          providerId: "ai-google",
          source: "provider",
          src: "asset-c.mp4",
          title: "AI Crowd in einem Club",
        },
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

    expect(replaced.playlist.map((clip) => clip.id)).toEqual([
      "asset-a:seg:0000",
      "asset-b",
    ]);
  });

  it("preserves active layers when refreshed clips are still available", () => {
    const state = reducePlayerState(createInitialPlayerState(demoClips), {
      type: "play-clip",
      clipId: "fractal-c",
    });
    const refreshed = reducePlayerState(state, {
      type: "replace-playlist",
      playlist: [demoClips[2], demoClips[0], demoClips[1]],
      libraryStatus: {
        readyCount: 3,
        duplicateCount: 0,
        errorCount: 0,
        networkRequired: false,
        discoveryStatus: "idle",
        activeSource: "library",
      },
    });

    expect(refreshed.activeLayer).toBe("B");
    expect(refreshed.crossfade).toBe(1);
    expect(refreshed.layers.B.clipId).toBe("fractal-c");
    expect(refreshed.selectedClipId).toBe("fractal-c");
  });

  it("applies party hardening modes and blocks network providers", () => {
    const state = createInitialPlayerState(demoClips);
    const safe = reducePlayerState(state, {
      type: "set-party-mode",
      mode: "safe",
      enabled: true,
    });
    const blocked = reducePlayerState(safe, {
      type: "set-provider-enabled",
      providerId: "youtube",
      enabled: true,
    });
    const lowResource = reducePlayerState(blocked, {
      type: "set-party-mode",
      mode: "lowResource",
      enabled: true,
    });

    expect(safe.hardening.modes.safe).toBe(true);
    expect(
      blocked.controls.providers.find((provider) => provider.id === "youtube")
        ?.enabled,
    ).toBe(false);
    expect(blocked.logs[0].message).toContain("blocked by Party Mode");
    expect(lowResource.visual.settings.intervalBeats).toBeGreaterThanOrEqual(
      128,
    );
    expect(lowResource.visual.settings.effectIntensity).toBeLessThanOrEqual(
      0.35,
    );
    expect(lowResource.visual.settings.maxPlaybackRate).toBeLessThanOrEqual(
      1.08,
    );
  });

  it("updates runtime hardening health and warmup status", () => {
    const state = createInitialPlayerState(demoClips);
    const checkedAt = new Date(Date.now() + 90_000).toISOString();
    const health = reducePlayerState(state, {
      type: "update-hardening-runtime",
      remoteClients: 2,
      watchdogs: [
        {
          id: "worker-jobs",
          label: "Worker Jobs",
          status: "ok",
          lastSeenAt: checkedAt,
          message: "0 running, 0 stale, 0 error.",
        },
      ],
      health: {
        overall: "ok",
        cache: "ok",
        library: "ok",
        output: "ok",
        logs: "ok",
        remote: "ok",
        worker: "ok",
        checkedAt,
        cacheBytes: 1024,
        cacheFiles: 4,
        issues: [],
      },
    });
    const warmup = reducePlayerState(health, {
      type: "mark-warmup-status",
      status: "ready",
      warmedClipIds: ["a", "a", "b"],
      targetClipCount: 2,
      message: "Warmup ready.",
    });

    expect(health.hardening.health.overall).toBe("ok");
    expect(health.hardening.session.remoteClients).toBe(2);
    expect(health.hardening.session.uptimeSeconds).toBeGreaterThanOrEqual(89);
    expect(warmup.hardening.warmup.status).toBe("ready");
    expect(warmup.hardening.warmup.warmedClipIds).toEqual(["a", "b"]);
  });
});
