import { describe, expect, it, vi } from "vitest";
import { TrackContextPoller } from "./trackContextPoller";
import { liveSourceFixture } from "./trackProviderTestFixtures";
import type { TrackSourcesStatus } from "./trackSourceContracts";

describe("TrackContextPoller", () => {
  it("dispatches once and reports queue changes separately", async () => {
    const dispatch = vi.fn();
    const onContextsChange = vi.fn();
    const first = status("one", "Current");
    const second = {
      ...first,
      songContexts: [
        first.songContexts[0]!,
        {
          ...first.songContexts[0]!,
          id: "context-next",
          position: 1,
          source: "queue" as const,
          title: "Next",
          trackId: "next",
        },
      ],
    };
    const loadStatus = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValue(second);
    const poller = new TrackContextPoller({
      dispatch,
      loadStatus,
      onContextsChange,
    });

    await poller.refreshOnce();
    await poller.refreshOnce();
    await poller.refreshOnce();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(onContextsChange).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenCalledWith({
      type: "set-track-context",
      context: expect.objectContaining({
        id: "context-one",
        providerId: "playlist-curator",
        title: "Current",
      }),
    });
  });

  it("clears stale context when every source becomes empty", async () => {
    const dispatch = vi.fn();
    const loadStatus = vi
      .fn()
      .mockResolvedValueOnce(status("one", "Current"))
      .mockResolvedValueOnce(status());
    const poller = new TrackContextPoller({ dispatch, loadStatus });
    await poller.refreshOnce();
    await poller.refreshOnce();
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "set-track-context",
      context: null,
    });
  });

  it("uses ShazamKit fallback only without an authoritative Curator current", async () => {
    const recognizeFallback = vi.fn();
    const loadStatus = vi
      .fn()
      .mockResolvedValueOnce(status(undefined, undefined, true))
      .mockResolvedValueOnce(status("recognized", "Recognized", true));
    const poller = new TrackContextPoller({
      dispatch: vi.fn(),
      fallbackCooldownMs: 0,
      loadStatus,
      recognizeFallback,
    });
    await poller.refreshOnce();
    expect(recognizeFallback).toHaveBeenCalledTimes(1);

    const withLive = new TrackContextPoller({
      dispatch: vi.fn(),
      loadStatus: async () => status("live", "Live", true, true),
      recognizeFallback,
    });
    await withLive.refreshOnce();
    expect(recognizeFallback).toHaveBeenCalledTimes(1);
  });

  it("keeps polling stable when a source fails", async () => {
    const dispatch = vi.fn();
    const poller = new TrackContextPoller({
      dispatch,
      loadStatus: async () => {
        throw new Error("offline");
      },
    });
    await expect(poller.refreshOnce()).resolves.toBeUndefined();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("does not treat an unselected DJ candidate as authoritative", async () => {
    const recognizeFallback = vi.fn();
    const ambiguous = status(undefined, undefined, true);
    ambiguous.playbackSources = [
      {
        id: "traktor",
        name: "Traktor Pro",
        kind: "dj-software",
        available: true,
        connected: true,
        running: true,
        authoritative: false,
        capabilities: { currentTrack: true, upcomingTracks: true },
        currentTrack: {
          id: "candidate",
          artists: ["DJ"],
          providerId: "traktor",
          source: "current",
          title: "Candidate",
        },
        upcomingTracks: [],
      },
    ];
    const poller = new TrackContextPoller({
      dispatch: vi.fn(),
      fallbackCooldownMs: 0,
      loadStatus: async () => ambiguous,
      recognizeFallback,
    });

    await poller.refreshOnce();

    expect(recognizeFallback).toHaveBeenCalledTimes(1);
  });

  it("publishes a future plan for pregeneration without applying it as now playing", async () => {
    const planned = status("plan", "Later Track");
    planned.songContexts[0]!.source = "plan";
    planned.songContexts[0]!.providerId = "traktor";
    const dispatch = vi.fn();
    const onContextsChange = vi.fn();
    const poller = new TrackContextPoller({
      dispatch,
      loadStatus: async () => planned,
      onContextsChange,
    });

    await poller.refreshOnce();

    expect(dispatch).not.toHaveBeenCalled();
    expect(onContextsChange).toHaveBeenCalledWith(planned.songContexts);
  });
});

function status(
  id?: string,
  title?: string,
  shazamConfigured = false,
  liveCurrent = false,
): TrackSourcesStatus {
  const context =
    id && title
      ? [
          {
            artist: "DJ Test",
            contextSource: "metadata" as const,
            contextSummary: "dance metadata",
            id: `context-${id}`,
            lyricsSummary: "",
            position: 0,
            providerId: "playlist-curator" as const,
            searchTerm: `${title} DJ Test`,
            source: "current" as const,
            summary: `Track: ${title}.`,
            title,
            trackId: id,
          },
        ]
      : [];
  return {
    curatorLive: liveSourceFixture({
      connected: liveCurrent,
      enabled: liveCurrent,
      currentTrack: liveCurrent
        ? {
            artists: ["DJ Test"],
            id: "live",
            providerId: "playlist-curator",
            source: "current",
            title: "Live",
          }
        : null,
    }),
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
      appServiceConfigured: shazamConfigured,
      appServiceStatusSource: shazamConfigured ? "runtime" : "unknown",
      appServiceStatus: shazamConfigured ? "configured" : "unknown",
      available: true,
      canAttemptRecognition: shazamConfigured,
      bundleId: "de.vossmedien.vjengine",
      configured: shazamConfigured,
      helperInstalled: true,
      id: "shazamkit",
      mode: "native-helper",
      note: "",
      requiredAppService: "ShazamKit",
    },
    songContexts: context,
  };
}
