import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerCommand } from "./playerState";
import { startTrackContextRuntime } from "./trackContextRuntime";
import { liveSourceFixture } from "./trackProviderTestFixtures";
import type { TrackSourcesStatus } from "./trackSourceContracts";

const initialDiscoverySetting = process.env.VJ_ENGINE_TRACK_PREGEN_DISCOVERY;

describe("track context runtime", () => {
  beforeEach(() => {
    process.env.VJ_ENGINE_TRACK_PREGEN_DISCOVERY = "1";
  });

  afterAll(() => {
    restoreEnv("VJ_ENGINE_TRACK_PREGEN_DISCOVERY", initialDiscoverySetting);
  });

  it("syncs existing library matches before starting track pregeneration", async () => {
    const calls: string[] = [];
    const runtime = startTrackContextRuntime({
      dispatch: (command: PlayerCommand) => {
        if (command.type === "set-track-context") {
          calls.push("dispatch");
        }
      },
      loadStatus: async () => statusWithContext(),
      startPregeneration: async () => {
        calls.push("pregeneration");
      },
      syncLibraryForTrack: () => {
        calls.push("library");
      },
    });

    await waitFor(() => calls.length === 3);
    runtime.stop();

    expect(calls).toEqual(["dispatch", "library", "pregeneration"]);
  });

  it("does not resync library when the active track did not change", async () => {
    const syncLibraryForTrack = vi.fn();
    const runtime = startTrackContextRuntime({
      dispatch: vi.fn(),
      loadStatus: async () => statusWithContext(),
      startPregeneration: async () => undefined,
      syncLibraryForTrack,
    });

    await waitFor(() => syncLibraryForTrack.mock.calls.length === 1);
    await runtime.refreshOnce();
    runtime.stop();

    expect(syncLibraryForTrack).toHaveBeenCalledTimes(1);
  });

  it("pre-generates again when upcoming contexts change", async () => {
    const dispatch = vi.fn();
    const startPregeneration = vi.fn();
    const syncLibraryForTrack = vi.fn();
    const firstStatus = statusWithContext();
    const secondStatus = statusWithUpcomingContext(firstStatus);
    const loadStatus = vi
      .fn()
      .mockResolvedValueOnce(firstStatus)
      .mockResolvedValueOnce(secondStatus);
    const runtime = startTrackContextRuntime({
      dispatch,
      loadStatus,
      startPregeneration,
      syncLibraryForTrack,
    });

    await waitFor(() => startPregeneration.mock.calls.length === 1);
    await runtime.refreshOnce();
    runtime.stop();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(syncLibraryForTrack).toHaveBeenCalledTimes(1);
    expect(startPregeneration).toHaveBeenCalledTimes(2);
  });

  it("pauses automatic pregeneration while set autopilot is active", async () => {
    const dispatch = vi.fn();
    const startPregeneration = vi.fn();
    const syncLibraryForTrack = vi.fn();
    const runtime = startTrackContextRuntime({
      dispatch,
      loadStatus: async () => statusWithContext(),
      shouldPausePregeneration: () => true,
      startPregeneration,
      syncLibraryForTrack,
    });

    await waitFor(() => syncLibraryForTrack.mock.calls.length === 1);
    runtime.stop();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(syncLibraryForTrack).toHaveBeenCalledTimes(1);
    expect(startPregeneration).not.toHaveBeenCalled();
  });

  it("does not start pregeneration when automatic sources are disabled", async () => {
    const originalDiscovery = process.env.VJ_ENGINE_TRACK_PREGEN_DISCOVERY;
    const originalIncludeAi = process.env.VJ_ENGINE_TRACK_PREGEN_INCLUDE_AI;
    const originalAiConfirmed = process.env.VJ_ENGINE_TRACK_PREGEN_AI_CONFIRMED;
    process.env.VJ_ENGINE_TRACK_PREGEN_DISCOVERY = "0";
    process.env.VJ_ENGINE_TRACK_PREGEN_INCLUDE_AI = "1";
    process.env.VJ_ENGINE_TRACK_PREGEN_AI_CONFIRMED = "0";

    try {
      const dispatch = vi.fn();
      const startPregeneration = vi.fn();
      const syncLibraryForTrack = vi.fn();
      const runtime = startTrackContextRuntime({
        dispatch,
        loadStatus: async () => statusWithContext(),
        startPregeneration,
        syncLibraryForTrack,
      });

      await waitFor(() => syncLibraryForTrack.mock.calls.length === 1);
      runtime.stop();

      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(startPregeneration).not.toHaveBeenCalled();
    } finally {
      restoreEnv("VJ_ENGINE_TRACK_PREGEN_DISCOVERY", originalDiscovery);
      restoreEnv("VJ_ENGINE_TRACK_PREGEN_INCLUDE_AI", originalIncludeAi);
      restoreEnv("VJ_ENGINE_TRACK_PREGEN_AI_CONFIRMED", originalAiConfirmed);
    }
  });
});

function statusWithContext(): TrackSourcesStatus {
  return {
    manualSetlist: {
      activeIndex: null,
      activeTrack: null,
      configured: false,
      count: 0,
      id: "manual-setlist",
      sourceLabel: "",
      tracks: [],
    },
    shazamkit: {
      appServiceConfigured: false,
      appServiceStatus: "unknown",
      appServiceStatusSource: "unknown",
      available: false,
      bundleId: "de.vossmedien.vjengine",
      canAttemptRecognition: false,
      configured: false,
      helperInstalled: false,
      id: "shazamkit",
      mode: "missing-helper",
      note: "",
      requiredAppService: "ShazamKit",
    },
    shazamkitRecognizedTrack: null,
    songContexts: [
      {
        artist: "DJ Test",
        contextSource: "metadata",
        contextSummary: "dark techno crowd footage",
        id: "context-runtime-track",
        lyricsSummary: "",
        position: 0,
        providerId: "playlist-curator",
        searchTerm: "Runtime Track DJ Test dark techno crowd footage",
        source: "current",
        summary: "Track: Runtime Track. Artist: DJ Test.",
        title: "Runtime Track",
        trackId: "curator:track:runtime",
      },
    ],
    curatorLive: liveSourceFixture(),
  };
}

function statusWithUpcomingContext(
  status: TrackSourcesStatus,
): TrackSourcesStatus {
  return {
    ...status,
    songContexts: [
      status.songContexts[0]!,
      {
        ...status.songContexts[0]!,
        id: "context-upcoming-track",
        position: 1,
        searchTerm: "Upcoming Track DJ Test dark techno crowd footage",
        source: "queue",
        title: "Upcoming Track",
        trackId: "curator:track:upcoming",
      },
    ],
  };
}

async function waitFor(condition: () => boolean): Promise<void> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < 1000) {
    if (condition()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  throw new Error("Timed out waiting for condition.");
}

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}
