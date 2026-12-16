import { describe, expect, it } from "vitest";
import {
  createInitialPlayerState,
  reducePlayerState,
  type MediaClip,
} from "./playerState";
import {
  enqueuePregeneratedAssetClips,
  queueEventSetAssetPacks,
} from "./pregenerationPlaylist";

describe("enqueuePregeneratedAssetClips", () => {
  it("appends concrete ready assets to the playlist", () => {
    const clip: MediaClip = {
      assetId: "asset-track",
      durationSeconds: 8,
      id: "asset-track",
      source: "provider",
      src: "/asset-track.mp4",
      title: "AI Track Clip",
      trackIds: ["spotify:track:current"],
    };
    const result = enqueuePregeneratedAssetClips({
      assetIds: ["asset-track"],
      loadClip: () => clip,
      state: createInitialPlayerState([]),
    });

    expect(result.changed).toBe(true);
    expect(result.state.playlist[0]).toMatchObject({
      id: "asset-track",
      trackIds: ["spotify:track:current"],
    });
  });

  it("appends several generated assets for the same track", () => {
    const clips: Record<string, MediaClip> = {
      "asset-a": {
        assetId: "asset-a",
        durationSeconds: 8,
        id: "asset-a",
        source: "provider",
        src: "/asset-a.mp4",
        title: "AI Track Clip A",
        trackIds: ["spotify:track:current"],
      },
      "asset-b": {
        assetId: "asset-b",
        durationSeconds: 8,
        id: "asset-b",
        source: "provider",
        src: "/asset-b.mp4",
        title: "AI Track Clip B",
        trackIds: ["spotify:track:current"],
      },
    };
    const result = enqueuePregeneratedAssetClips({
      assetIds: ["asset-a", "asset-b"],
      loadClip: (assetId) => clips[assetId] ?? null,
      state: createInitialPlayerState([]),
    });

    expect(result.changed).toBe(true);
    expect(result.state.playlist.map((clip) => clip.id)).toEqual([
      "asset-a",
      "asset-b",
    ]);
    expect(result.state.playlist.map((clip) => clip.trackIds)).toEqual([
      ["spotify:track:current"],
      ["spotify:track:current"],
    ]);
  });

  it("does not duplicate the same pregenerated asset", () => {
    const clip: MediaClip = {
      assetId: "asset-track",
      durationSeconds: 8,
      id: "asset-track",
      source: "provider",
      src: "/asset-track.mp4",
      title: "AI Track Clip",
      trackIds: ["spotify:track:current"],
    };
    const result = enqueuePregeneratedAssetClips({
      assetIds: ["asset-track", "asset-track"],
      loadClip: () => clip,
      state: createInitialPlayerState([]),
    });

    expect(result.state.playlist.map((queued) => queued.id)).toEqual([
      "asset-track",
    ]);
  });

  it("reports unchanged when no asset can be loaded", () => {
    const state = createInitialPlayerState([]);
    const result = enqueuePregeneratedAssetClips({
      assetIds: ["missing"],
      loadClip: () => null,
      state,
    });

    expect(result).toEqual({ changed: false, state });
  });

  it("reenables a pregenerated clip provider for scheduler playback", () => {
    const clip: MediaClip = {
      assetId: "asset-track",
      durationSeconds: 8,
      id: "asset-track",
      providerId: "youtube",
      source: "provider",
      src: "/asset-track.mp4",
      title: "Prepared Current Track Clip",
      trackIds: ["manual-track"],
    };
    let state = createInitialPlayerState([
      {
        durationSeconds: 8,
        id: "generic",
        providerId: "ai-google",
        source: "provider",
        src: "/generic.mp4",
        title: "Generic AI Clip",
      },
    ]);
    state = reducePlayerState(state, {
      type: "set-provider-enabled",
      providerId: "youtube",
      enabled: false,
    });
    state = reducePlayerState(state, {
      type: "set-track-context",
      context: {
        id: "context-manual-track",
        title: "Manual Track",
        trackId: "manual-track",
      },
    });

    const result = enqueuePregeneratedAssetClips({
      assetIds: ["asset-track"],
      loadClip: () => clip,
      state,
    });
    const switched = reducePlayerState(result.state, schedulerSwitchCommand());

    expect(
      result.state.controls.providers.find(
        (provider) => provider.id === "youtube",
      )?.enabled,
    ).toBe(true);
    expect(switched.selectedClipId).toBe("asset-track");
  });

  it("places current and next Event Set packs after the active clip", () => {
    const clips = Object.fromEntries(
      ["active", "unrelated", "current-a", "current-b", "next-a"].map((id) => [
        id,
        mediaClip(id),
      ]),
    );
    const state = createInitialPlayerState([
      clips.active,
      clips["next-a"],
      clips.unrelated,
      clips["current-b"],
    ]);
    const result = queueEventSetAssetPacks({
      currentAssetIds: ["current-a", "current-b"],
      loadClip: (assetId) => clips[assetId] ?? null,
      nextAssetIds: ["next-a"],
      state,
    });

    expect(result.changed).toBe(true);
    expect(result.state.playlist.map((clip) => clip.id)).toEqual([
      "active",
      "current-a",
      "current-b",
      "next-a",
      "unrelated",
    ]);
  });
});

function mediaClip(id: string): MediaClip {
  return {
    assetId: id,
    durationSeconds: 8,
    id,
    source: "provider",
    src: `/${id}.mp4`,
    title: id,
  };
}

function schedulerSwitchCommand() {
  return {
    type: "scheduler-switch" as const,
    beatIndex: 16,
    crossfadeMs: 640,
    frame: {
      atMs: 10_000,
      bpm: 130,
      beatIndex: 16,
      confidence: 0.95,
      mode: "locked" as const,
      phase: 0,
      uniforms: {
        bloom: 0.2,
        contrast: 1,
        energy: 0.5,
        flash: 0,
        high: 0.1,
        hueRotateDeg: 0,
        low: 0.4,
        mid: 0.3,
        pulse: 0.6,
        saturation: 1,
      },
    },
    nextSwitchBeat: 32,
    playbackRates: { A: 1, B: 1 },
    reason: "test",
  };
}
