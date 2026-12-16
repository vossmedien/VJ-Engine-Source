import { describe, expect, it, vi } from "vitest";
import type { EventSetRuntimeStatus } from "./eventSetApplicationContracts";
import { MainEventSetPlayback } from "./mainEventSetPlayback";

describe("MainEventSetPlayback", () => {
  it("queues current and next exact packs", () => {
    const queueAssets = vi.fn(() => true);
    const playback = new MainEventSetPlayback({
      assets: {
        forTrack: (id) =>
          id === "canonical:one" ? ["asset-a", "asset-b"] : ["asset-c"],
        forPool: () => ["pool-a"],
      },
      queueAssets,
    });

    playback.apply(status());
    playback.apply(status());

    expect(queueAssets).toHaveBeenCalledOnce();
    expect(queueAssets).toHaveBeenCalledWith(
      ["asset-a", "asset-b"],
      ["asset-c"],
    );
  });

  it("uses the shared pool when a pack is missing", () => {
    const queueAssets = vi.fn(() => true);
    const playback = new MainEventSetPlayback({
      assets: {
        forTrack: () => [],
        forPool: () => ["pool-a", "pool-b"],
      },
      queueAssets,
    });

    playback.apply(status());

    expect(queueAssets).toHaveBeenCalledWith(["pool-a", "pool-b"], []);
  });

  it("retries packs that could not be queued yet", () => {
    const queueAssets = vi
      .fn()
      .mockReturnValueOnce(false)
      .mockReturnValue(true);
    const playback = new MainEventSetPlayback({
      assets: {
        forTrack: (id) => (id === "canonical:one" ? ["asset-a"] : []),
        forPool: () => [],
      },
      queueAssets,
    });

    playback.apply(status());
    playback.apply(status());
    playback.apply(status());

    expect(queueAssets).toHaveBeenCalledTimes(2);
  });

  it("reapplies unchanged packs after a library refresh", () => {
    const queueAssets = vi.fn(() => true);
    const playback = new MainEventSetPlayback({
      assets: {
        forTrack: (id) => (id === "canonical:one" ? ["asset-a"] : []),
        forPool: () => [],
      },
      queueAssets,
    });

    playback.apply(status());
    playback.reapply(status());

    expect(queueAssets).toHaveBeenCalledTimes(2);
  });

  it("does not queue an active event set while a direct player is active", () => {
    const queueAssets = vi.fn(() => true);
    const playback = new MainEventSetPlayback({
      assets: {
        forTrack: () => ["asset-a"],
        forPool: () => ["pool-a"],
      },
      enabled: () => false,
      queueAssets,
    });

    playback.apply(status());

    expect(queueAssets).not.toHaveBeenCalled();
  });
});

function status(): EventSetRuntimeStatus {
  return {
    connection: {
      connected: true,
      baseUrl: "https://curator.example",
      deviceId: "device",
      deviceName: "Mac",
      scopes: ["event-sets:read"],
      spotifyLiveEnabled: false,
    },
    sets: [],
    state: {
      activeEventSetId: "set-one",
      activeVersionId: "version-one",
      manualPosition: 0,
      mode: "manual",
    },
    current: {
      canonicalTrackId: "canonical:one",
      eventSetTrackId: "set-track-one",
      position: 0,
      title: "Track One",
      artist: "Artist",
      matchQuality: "manual",
      source: "event-set",
    },
    next: {
      canonicalTrackId: "canonical:two",
      eventSetTrackId: "set-track-two",
      position: 1,
      title: "Track Two",
      artist: "Artist",
      matchQuality: "manual",
      source: "event-set",
    },
    preparation: null,
    staleVersion: false,
    liveUpdatedAt: null,
    remainingTrackMs: null,
    error: null,
    updatedAt: "2026-07-14T10:00:00.000Z",
  };
}
