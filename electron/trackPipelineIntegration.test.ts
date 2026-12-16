import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventSetRuntimeStatus } from "./eventSetApplicationContracts";
import { createInitialPlayerState, reducePlayerState } from "./playerState";
import { TrackContextPoller } from "./trackContextPoller";
import { TrackSourceCoordinator } from "./trackSourceCoordinator";

let runtimeRoot = "";
let eventStatus: EventSetRuntimeStatus;

describe("track source pipeline", () => {
  beforeEach(() => {
    runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-track-source-"));
    eventStatus = eventSetStatus();
  });

  afterEach(() => {
    fs.rmSync(runtimeRoot, { force: true, recursive: true });
    vi.restoreAllMocks();
  });

  it("routes Curator current and next through scheduling without local provider credentials", async () => {
    const source = coordinator();
    let player = createInitialPlayerState([]);
    const contextsChanged = vi.fn();
    const poller = new TrackContextPoller({
      dispatch: (command) => {
        player = reducePlayerState(player, command);
      },
      loadStatus: () => source.status(),
      onContextsChange: contextsChanged,
    });

    await poller.refreshOnce();

    expect(player.controls.trackContext).toMatchObject({
      providerId: "playlist-curator",
      title: "Current Track",
    });
    expect(contextsChanged.mock.calls[0]?.[0]).toHaveLength(2);
    expect(JSON.stringify(await source.status())).not.toContain("clientSecret");
    expect(JSON.stringify(await source.status())).not.toContain("accessToken");
  });

  it("keeps the manual set position fully offline", async () => {
    const source = coordinator();
    await source.importSetlist({
      label: "Offline Set",
      text: "First Track | DJ One | Techno\nSecond Track | DJ Two | House",
    });
    expect(source.setActiveSetlistTrack({ direction: "next" })).toMatchObject({
      ok: true,
    });

    eventStatus = eventSetStatus({ current: null, next: null });
    const status = await source.status();

    expect(status.manualSetlist.activeIndex).toBe(1);
    expect(status.songContexts[0]).toMatchObject({
      providerId: "manual-setlist",
      title: "Second Track",
    });
  });

  it("updates queue contexts when Curator advances", async () => {
    const source = coordinator();
    const changed = vi.fn();
    const poller = new TrackContextPoller({
      dispatch: vi.fn(),
      loadStatus: () => source.status(),
      onContextsChange: changed,
    });
    await poller.refreshOnce();
    eventStatus = eventSetStatus({
      current: runtimeTrack("track-next", "Next Track", 1),
      next: runtimeTrack("track-later", "Later Track", 2),
    });
    await poller.refreshOnce();

    expect(changed).toHaveBeenCalledTimes(2);
    expect(
      changed.mock.calls[1]?.[0].map((item: { title: string }) => item.title),
    ).toEqual(["Next Track", "Later Track"]);
  });

  it("keeps microphone beat input independent from manual track planning", async () => {
    const source = coordinator({ suppressPlaylistSources: () => true });
    await source.importSetlist({
      label: "Offline Set",
      text: "Manual Track | DJ One | Techno",
    });

    const status = await source.status();

    expect(status.curatorLive.currentTrack?.title).toBe("Current Track");
    expect(status.manualSetlist.tracks).toHaveLength(1);
    expect(status.songContexts.map((context) => context.title)).toEqual([
      "Manual Track",
    ]);
  });
});

function coordinator(
  options: { suppressPlaylistSources?: () => boolean } = {},
) {
  return new TrackSourceCoordinator({
    runtimeRoot,
    eventSetStatus: () => eventStatus,
    playbackSources: [],
    suppressPlaylistSources: options.suppressPlaylistSources,
  });
}

function eventSetStatus(
  patch: Partial<EventSetRuntimeStatus> = {},
): EventSetRuntimeStatus {
  return {
    connection: {
      baseUrl: "https://playlist-curator.example",
      connected: true,
      deviceId: "device-1",
      deviceName: "VJ Mac",
      scopes: ["event-sets:read"],
      spotifyLiveEnabled: true,
    },
    sets: [],
    state: {
      activeEventSetId: "set-1",
      activeVersionId: "version-1",
      manualPosition: 0,
      mode: "spotify-live",
    },
    current: runtimeTrack("track-current", "Current Track", 0),
    next: runtimeTrack("track-next", "Next Track", 1),
    preparation: null,
    staleVersion: false,
    liveUpdatedAt: "2026-07-14T12:00:00.000Z",
    remainingTrackMs: 30_000,
    error: null,
    updatedAt: "2026-07-14T12:00:00.000Z",
    ...patch,
  };
}

function runtimeTrack(id: string, title: string, position: number) {
  return {
    canonicalTrackId: id,
    eventSetTrackId: `event-${id}`,
    position,
    title,
    artist: "DJ Test",
    matchQuality: "exact" as const,
    source: "spotify-live" as const,
  };
}
