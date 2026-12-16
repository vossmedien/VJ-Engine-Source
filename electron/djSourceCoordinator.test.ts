import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventSetRuntimeStatus } from "./eventSetApplicationContracts";
import type {
  PlaybackTrackSource,
  PlaybackTrackSourceStatus,
} from "./trackSourceContracts";
import { TrackSourceCoordinator } from "./trackSourceCoordinator";

let runtimeRoot = "";

beforeEach(() => {
  runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-dj-coordinator-"));
});

afterEach(() => {
  fs.rmSync(runtimeRoot, { force: true, recursive: true });
});

describe("DJ source coordination", () => {
  it("does not guess when two high-confidence live sources are present", async () => {
    const traktor = fakeSource("traktor", "Traktor");
    const virtualdj = fakeSource("virtualdj", "VirtualDJ");
    const coordinator = createCoordinator([traktor.source, virtualdj.source]);

    const status = await coordinator.status();

    expect(status.selection).toMatchObject({
      mode: "auto",
      authoritativeSourceId: null,
    });
    expect(status.songContexts).toEqual([]);
    expect(traktor.setActive).toHaveBeenLastCalledWith(false);
    expect(virtualdj.setActive).toHaveBeenLastCalledWith(false);
  });

  it("persists manual authority and exposes its current and later tracks", async () => {
    const traktor = fakeSource("traktor", "Traktor");
    const virtualdj = fakeSource("virtualdj", "VirtualDJ");
    const coordinator = createCoordinator([traktor.source, virtualdj.source]);
    coordinator.setSourceSelection({ mode: "manual", sourceId: "traktor" });

    const status = await coordinator.status();

    expect(status.selection).toMatchObject({
      authoritativeSourceId: "traktor",
      reason: "manual",
    });
    expect(status.songContexts.map((context) => context.title)).toEqual([
      "Traktor Live",
      "Traktor Next",
    ]);
    expect(traktor.setActive).toHaveBeenLastCalledWith(true);
    expect(virtualdj.setActive).toHaveBeenLastCalledWith(false);
  });

  it("starts the only available DJ live source in automatic mode", async () => {
    const traktor = fakeSource("traktor", "Traktor", {
      connected: false,
      confidence: 0,
      currentTrack: null,
      health: "needs-setup",
      running: false,
    });
    const coordinator = createCoordinator([traktor.source]);

    const status = await coordinator.status();

    expect(status.selection).toMatchObject({
      authoritativeSourceId: "traktor",
      reason: "single-available-dj-source",
    });
    expect(traktor.setActive).toHaveBeenLastCalledWith(true);
  });

  it("adopts one unambiguous read-only plan source without calling it live", async () => {
    const plan = fakeSource("traktor", "rekordbox", {
      capabilities: { currentTrack: false, upcomingTracks: true },
      connected: false,
      currentTrack: null,
      health: "ready",
      running: false,
    });
    const coordinator = createCoordinator([plan.source]);

    const status = await coordinator.status();

    expect(status.selection).toMatchObject({
      authoritativeSourceId: "traktor",
      reason: "single-plan-source",
    });
    expect(status.songContexts[0]).toMatchObject({
      source: "plan",
      title: "rekordbox Next",
    });
  });

  it("keeps the selected DJ track source active while microphone supplies beat", async () => {
    const traktor = fakeSource("traktor", "Traktor");
    const coordinator = createCoordinator([traktor.source], true);
    coordinator.setSourceSelection({ mode: "manual", sourceId: "traktor" });

    const status = await coordinator.status();

    expect(traktor.setActive).toHaveBeenLastCalledWith(true);
    expect(status.songContexts[0]?.title).toBe("Traktor Live");
  });

  it("requires a stronger automatic source to win twice before switching", async () => {
    let now = 1_000;
    const traktor = fakeSource("traktor", "Traktor");
    const virtualdj = fakeSource("virtualdj", "VirtualDJ", {
      available: false,
      connected: false,
      confidence: 0,
      currentTrack: null,
      health: "offline",
      running: false,
    });
    const coordinator = createCoordinator(
      [traktor.source, virtualdj.source],
      false,
      () => now,
    );

    expect((await coordinator.status()).selection).toMatchObject({
      authoritativeSourceId: "traktor",
    });
    Object.assign(traktor.statusSnapshot, {
      available: false,
      connected: false,
      currentTrack: null,
      health: "offline",
      running: false,
    });
    Object.assign(virtualdj.statusSnapshot, {
      available: true,
      connected: true,
      confidence: 0.95,
      currentTrack: {
        id: "virtualdj:new-live",
        artists: ["DJ Test"],
        confidence: 0.95,
        providerId: "virtualdj",
        source: "current",
        title: "New Live",
      },
      health: "ready",
      running: true,
    });

    now += 1_000;
    expect((await coordinator.status()).selection).toMatchObject({
      authoritativeSourceId: "traktor",
      reason: "hysteresis-retained",
    });
    now += 1_000;
    expect((await coordinator.status()).selection).toMatchObject({
      authoritativeSourceId: "virtualdj",
      reason: "confirmed-switch",
    });
  });

  it("publishes latency, lifecycle, and failure backoff diagnostics", async () => {
    const source: PlaybackTrackSource = {
      id: "traktor",
      setActive: vi.fn(),
      status: vi.fn().mockRejectedValue(new Error("adapter_unavailable")),
    };
    const coordinator = createCoordinator([source]);
    coordinator.setSourceSelection({ mode: "manual", sourceId: "traktor" });

    const status = await coordinator.status();
    const diagnostics = status.playbackSources?.[0]?.observability;

    expect(status.playbackSources?.[0]).toMatchObject({
      error: "adapter_unavailable",
      health: "error",
    });
    expect(diagnostics).toMatchObject({
      activeRequested: true,
      consecutiveFailures: 1,
      lifecycle: "backoff",
    });
    expect(diagnostics?.pollLatencyMs).toBeGreaterThanOrEqual(0);
    expect(diagnostics?.retryAt).toBeTruthy();
  });

  it("times out a hung adapter without blocking the player status", async () => {
    const source: PlaybackTrackSource = {
      id: "traktor",
      status: () => new Promise(() => undefined),
    };
    const coordinator = new TrackSourceCoordinator({
      eventSetStatus: () => emptyEventStatus(),
      playbackSources: [source],
      runtimeRoot,
      statusTimeoutMs: 10,
    });

    const status = await coordinator.status();

    expect(status.playbackSources?.[0]).toMatchObject({
      error: "track_source_status_timeout",
      health: "error",
    });
  });
});

function fakeSource(
  id: "traktor" | "virtualdj",
  name: string,
  patch: Partial<PlaybackTrackSourceStatus> = {},
) {
  const setActive = vi.fn();
  const status: PlaybackTrackSourceStatus = {
    id,
    name,
    kind: "dj-software",
    available: true,
    connected: true,
    running: true,
    capabilities: { currentTrack: true, upcomingTracks: true },
    confidence: 0.95,
    currentTrack: {
      id: `${id}:live`,
      artists: ["DJ Test"],
      confidence: 0.95,
      providerId: id,
      source: "current",
      title: `${name} Live`,
    },
    upcomingTracks: [
      {
        id: `${id}:next`,
        artists: ["DJ Test"],
        providerId: id,
        source: "plan",
        title: `${name} Next`,
      },
    ],
    ...patch,
  };
  return {
    setActive,
    statusSnapshot: status,
    source: {
      id,
      setActive,
      status: async () => status,
    } satisfies PlaybackTrackSource,
  };
}

function createCoordinator(
  playbackSources: PlaybackTrackSource[],
  microphone = false,
  now?: () => number,
) {
  return new TrackSourceCoordinator({
    runtimeRoot,
    eventSetStatus: () => emptyEventStatus(),
    playbackSources,
    suppressPlaylistSources: () => microphone,
    now,
  });
}

function emptyEventStatus(): EventSetRuntimeStatus {
  return {
    connection: {
      baseUrl: "",
      connected: false,
      deviceId: "",
      deviceName: "",
      scopes: [],
      spotifyLiveEnabled: false,
    },
    sets: [],
    state: {
      activeEventSetId: null,
      activeVersionId: null,
      manualPosition: 0,
      mode: "manual",
    },
    current: null,
    next: null,
    preparation: null,
    staleVersion: false,
    liveUpdatedAt: null,
    remainingTrackMs: null,
    error: null,
    updatedAt: new Date(0).toISOString(),
  };
}
