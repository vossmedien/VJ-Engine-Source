import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventModeRunStatus } from "./aiVideoJobs";
import type { CuratorRunRequest, CuratorRunStatus } from "./curatorJobs";
import { TrackPregenerationQueue } from "./trackPregenerationQueue";
import {
  curatorRun,
  eventRun,
  trackProviderStatus,
} from "./trackPregenerationTestFixtures";

describe("TrackPregenerationQueue", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts discovery and AI jobs for upcoming track contexts", async () => {
    const startCuratorRun = vi.fn((request) => ({
      ...curatorRun("curator_one"),
      style: request.style,
    }));
    const startEventModeRun = vi.fn((request) => ({
      ...eventRun(`event_${request.trackContext.title}`),
      trackContext: request.trackContext,
    }));
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun,
      getCuratorRun: () => curatorRun("curator"),
      cancelCuratorRun: () => null,
      startEventModeRun,
      getEventModeRun: () => eventRun("event"),
      cancelEventModeRun: () => null,
    });

    const run = await queue.start({
      discoveryMaxDownloads: 3,
      discoveryMaxDurationSeconds: 300,
      discoveryMinDurationSeconds: 20,
      discoveryMinQualityScore: 0.7,
      discoveryPerQueryLimit: 9,
      discoveryProviders: ["youtube", "pexels"],
      discoveryRejectTags: ["static", "slideshow"],
      discoveryTargetCount: 4,
      includeAi: true,
      maxTracks: 2,
      mock: true,
    });

    expect(run.status).toBe("running");
    expect(run.tasks).toHaveLength(2);
    expect(run.tasks[0]).toMatchObject({
      curatorStatus: "running",
      eventStatus: "running",
    });
    expect(run.tasks[1]).toMatchObject({
      curatorStatus: "queued",
      eventStatus: "running",
    });
    expect(startCuratorRun).toHaveBeenCalledTimes(1);
    expect(startEventModeRun).toHaveBeenCalledTimes(2);
    expect(startCuratorRun.mock.calls[0]?.[0]).toMatchObject({
      maxDownloads: 3,
      maxDurationSeconds: 300,
      minDurationSeconds: 20,
      minQualityScore: 0.7,
      perQueryLimit: 9,
      providers: ["youtube", "pexels"],
      rejectTags: ["static", "slideshow"],
      style: "techno+industrial+night+euphoric+crowd+dancer",
      targetCount: 4,
    });
    expect(startCuratorRun.mock.calls[0]?.[0].sourceMetadata).toMatchObject({
      track_context: {
        artist: "DJ Test",
        bpm: 132,
        contextSource: "lyrics-summary",
        genre: "Dark Techno",
        lyricsSummary: "lyrics describe an underground release",
        position: 0,
        providerId: "playlist-curator",
        source: "current",
        title: "Track One",
      },
      track_links: [
        {
          canonicalTrackId: "one",
          trackIds: ["one"],
          source: "track-pregeneration",
        },
      ],
    });
    expect(startEventModeRun.mock.calls[0]?.[0].trackContext).toMatchObject({
      contextSource: "lyrics-summary",
      lyricsSummary: "lyrics describe an underground release",
      position: 0,
      providerId: "playlist-curator",
      source: "current",
      title: "Track One",
    });
    expect(startEventModeRun.mock.calls[0]?.[0].presetIds).toEqual(["techno"]);
  });

  it("runs discovery jobs sequentially", async () => {
    const statuses = new Map<string, CuratorRunStatus["status"]>();
    let curatorIndex = 0;
    const startCuratorRun = vi.fn((_request: CuratorRunRequest) => {
      void _request;
      curatorIndex += 1;
      const id = `curator_${curatorIndex}`;
      statuses.set(id, "running");
      return curatorRun(id);
    });
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun,
      getCuratorRun: (id) => ({
        ...curatorRun(id),
        status: statuses.get(id) ?? "running",
      }),
      cancelCuratorRun: () => null,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun: () => null,
    });

    const run = await queue.start({ includeAi: false, maxTracks: 2 });

    expect(startCuratorRun).toHaveBeenCalledTimes(1);
    expect(run.tasks.map((task) => task.curatorStatus)).toEqual([
      "running",
      "queued",
    ]);

    statuses.set("curator_1", "completed");
    const afterFirst = queue.get(run.id);

    expect(startCuratorRun).toHaveBeenCalledTimes(2);
    expect(afterFirst?.tasks.map((task) => task.curatorStatus)).toEqual([
      "completed",
      "running",
    ]);

    statuses.set("curator_2", "completed");
    expect(queue.get(run.id)?.status).toBe("completed");
  });

  it("pauses queued discovery while set autopilot is active", async () => {
    let paused = true;
    const startCuratorRun = vi.fn(() => curatorRun("curator_one"));
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun,
      getCuratorRun: () => null,
      cancelCuratorRun: () => null,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun: () => null,
      shouldPauseDiscovery: () => paused,
    });

    const run = await queue.start({ includeAi: false, maxTracks: 2 });

    expect(startCuratorRun).not.toHaveBeenCalled();
    expect(run.tasks.map((task) => task.curatorStatus)).toEqual([
      "queued",
      "queued",
    ]);

    paused = false;
    const resumed = queue.get(run.id);

    expect(startCuratorRun).toHaveBeenCalledTimes(1);
    expect(resumed?.tasks.map((task) => task.curatorStatus)).toEqual([
      "running",
      "queued",
    ]);
  });

  it("cancels running track pregeneration without starting queued discovery", async () => {
    const cancelCuratorRun = vi.fn(() => null);
    const startCuratorRun = vi.fn(() => curatorRun("curator_one"));
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun,
      getCuratorRun: () => curatorRun("curator_one"),
      cancelCuratorRun,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun: () => null,
    });

    const run = await queue.start({ includeAi: false, maxTracks: 2 });
    queue.cancelRunning("Paused by set autopilot.");
    const cancelled = queue.get(run.id);

    expect(cancelCuratorRun).toHaveBeenCalledWith("curator_one");
    expect(startCuratorRun).toHaveBeenCalledTimes(1);
    expect(cancelled).toMatchObject({
      error: "Paused by set autopilot.",
      status: "cancelled",
    });
    expect(cancelled?.tasks.map((task) => task.curatorStatus)).toEqual([
      "cancelled",
      "cancelled",
    ]);
  });

  it("uses requested web metadata enrichment for pregenerated track context", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            recordings: [
              {
                title: "Track Two",
                "artist-credit": [{ artist: { name: "DJ Test" } }],
                releases: [
                  {
                    title: "Warehouse Metadata",
                    date: "2026-07-05",
                    "release-group": { "primary-type": "Single" },
                  },
                ],
                tags: [{ name: "industrial techno" }],
              },
            ],
          }),
        ),
    );
    vi.stubGlobal("fetch", fetchImpl);
    const startCuratorRun = vi.fn((request) => ({
      ...curatorRun("curator_one"),
      style: request.style,
    }));
    const startEventModeRun = vi.fn((request) => ({
      ...eventRun(`event_${request.trackContext.title}`),
      trackContext: request.trackContext,
    }));
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () =>
        trackProviderStatus({
          contextSource: "metadata",
          lyricsSummary: "",
          title: "Track Two",
          trackId: "two",
        }),
      startCuratorRun,
      getCuratorRun: () => curatorRun("curator"),
      cancelCuratorRun: () => null,
      startEventModeRun,
      getEventModeRun: () => eventRun("event"),
      cancelEventModeRun: () => null,
    });

    const run = await queue.start({
      includeAi: true,
      maxTracks: 1,
      mock: true,
      useWebMetadata: true,
    });

    expect(run.tasks[0]?.trackContext).toMatchObject({
      contextSource: "web-summary",
      contextSummary:
        "Web metadata: release Warehouse Metadata, Single, released 2026, " +
        "industrial techno",
      title: "Track Two",
    });
    expect(startCuratorRun.mock.calls[0]?.[0].sourceMetadata).toMatchObject({
      track_context: {
        contextSource: "web-summary",
        title: "Track Two",
      },
    });
    expect(startEventModeRun.mock.calls[0]?.[0].trackContext).toMatchObject({
      contextSource: "web-summary",
      title: "Track Two",
    });
  });

  it("passes previous task assets as exclusions to later discovery jobs", async () => {
    const statuses = new Map<string, CuratorRunStatus["status"]>();
    let curatorIndex = 0;
    const startCuratorRun = vi.fn((_request: CuratorRunRequest) => {
      void _request;
      curatorIndex += 1;
      const id = `curator_${curatorIndex}`;
      statuses.set(id, "running");
      return curatorRun(id);
    });
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun,
      getCuratorRun: (id) => ({
        ...curatorRun(id),
        status: statuses.get(id) ?? "running",
        summary: {
          ready_asset_ids: [`asset_${id}`],
        },
      }),
      cancelCuratorRun: () => null,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun: () => null,
    });
    const run = await queue.start({ includeAi: false, maxTracks: 2 });

    statuses.set("curator_1", "completed");
    queue.get(run.id);

    expect(startCuratorRun).toHaveBeenCalledTimes(2);
    expect(startCuratorRun.mock.calls[1]?.[0].sourceMetadata).toMatchObject({
      excluded_asset_ids: ["asset_curator_1"],
      track_links: [
        {
          canonicalTrackId: "two",
          trackIds: ["two"],
          source: "track-pregeneration",
        },
      ],
    });
  });

  it("runs discovery globally sequentially across runs", async () => {
    const statuses = new Map<string, CuratorRunStatus["status"]>();
    let curatorIndex = 0;
    let version: "first" | "second" = "first";
    const startCuratorRun = vi.fn(() => {
      curatorIndex += 1;
      const id = `curator_${curatorIndex}`;
      statuses.set(id, "running");
      return curatorRun(id);
    });
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () =>
        version === "first"
          ? trackProviderStatus()
          : trackProviderStatus({ title: "Changed Track", trackId: "changed" }),
      startCuratorRun,
      getCuratorRun: (id) => ({
        ...curatorRun(id),
        status: statuses.get(id) ?? "running",
      }),
      cancelCuratorRun: () => null,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun: () => null,
    });

    const firstRun = await queue.start({
      includeAi: false,
      maxTracks: 2,
      supersedeRunning: false,
    });
    version = "second";
    const secondRun = await queue.start({
      includeAi: false,
      maxTracks: 2,
      supersedeRunning: false,
    });

    expect(firstRun.id).not.toBe(secondRun.id);
    expect(startCuratorRun).toHaveBeenCalledTimes(1);
    expect(secondRun.tasks[0]?.curatorStatus).toBe("queued");

    statuses.set("curator_1", "completed");
    expect(queue.get(firstRun.id)?.tasks[1]?.curatorStatus).toBe("running");
    expect(startCuratorRun).toHaveBeenCalledTimes(2);

    statuses.set("curator_2", "completed");
    expect(queue.get(firstRun.id)?.status).toBe("completed");
    expect(queue.get(secondRun.id)?.tasks[0]?.curatorStatus).toBe("running");
    expect(startCuratorRun).toHaveBeenCalledTimes(3);
  });

  it("supersedes older running runs by default", async () => {
    const statuses = new Map<string, CuratorRunStatus["status"]>();
    let curatorIndex = 0;
    let version: "first" | "second" = "first";
    const cancelCuratorRun = vi.fn();
    const startCuratorRun = vi.fn(() => {
      curatorIndex += 1;
      const id = `curator_${curatorIndex}`;
      statuses.set(id, "running");
      return curatorRun(id);
    });
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () =>
        version === "first"
          ? trackProviderStatus()
          : trackProviderStatus({ title: "Changed Track", trackId: "changed" }),
      startCuratorRun,
      getCuratorRun: (id) => ({
        ...curatorRun(id),
        status: statuses.get(id) ?? "running",
      }),
      cancelCuratorRun,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun: () => null,
    });

    const firstRun = await queue.start({ includeAi: false, maxTracks: 2 });
    version = "second";
    const secondRun = await queue.start({ includeAi: false, maxTracks: 2 });

    expect(queue.get(firstRun.id)).toMatchObject({
      error: "Superseded by a newer track pregeneration run.",
      status: "cancelled",
      tasks: [{ curatorStatus: "cancelled" }, { curatorStatus: "cancelled" }],
    });
    expect(secondRun.id).not.toBe(firstRun.id);
    expect(secondRun.tasks[0]?.curatorStatus).toBe("running");
    expect(cancelCuratorRun).toHaveBeenCalledWith("curator_1");
    expect(startCuratorRun).toHaveBeenCalledTimes(2);
  });

  it("cancels child runs", async () => {
    const cancelCuratorRun = vi.fn();
    const cancelEventModeRun = vi.fn();
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun: () => curatorRun("curator_one"),
      getCuratorRun: () => curatorRun("curator_one"),
      cancelCuratorRun,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun,
    });
    const run = await queue.start({ includeAi: true, maxTracks: 1 });
    const cancelled = queue.cancel(run.id);

    expect(cancelled?.status).toBe("cancelled");
    expect(cancelled?.tasks[0]).toMatchObject({
      curatorStatus: "cancelled",
      eventStatus: "cancelled",
    });
    expect(cancelCuratorRun).toHaveBeenCalledWith("curator_one");
    expect(cancelEventModeRun).toHaveBeenCalledWith("event_one");
  });

  it("normalizes inverted discovery duration windows", async () => {
    const startCuratorRun = vi.fn((request) => ({
      ...curatorRun("curator_one"),
      style: request.style,
    }));
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun,
      getCuratorRun: () => curatorRun("curator_one"),
      cancelCuratorRun: () => null,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun: () => null,
    });

    await queue.start({
      discoveryMaxDurationSeconds: 20,
      discoveryMinDurationSeconds: 120,
      includeAi: false,
      maxTracks: 1,
    });

    expect(startCuratorRun.mock.calls[0]?.[0]).toMatchObject({
      maxDurationSeconds: 120,
      minDurationSeconds: 20,
    });
  });

  it("reuses an identical running pregeneration run", async () => {
    const startCuratorRun = vi.fn(() => curatorRun("curator_one"));
    const startEventModeRun = vi.fn(() => eventRun("event_one"));
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun,
      getCuratorRun: () => curatorRun("curator_one"),
      cancelCuratorRun: () => null,
      startEventModeRun,
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun: () => null,
    });
    const request = {
      discoveryMaxDownloads: 2,
      discoveryProviders: ["youtube"],
      includeAi: true,
      maxTracks: 1,
      mock: true,
    };

    const first = await queue.start(request);
    const second = await queue.start(request);

    expect(second.id).toBe(first.id);
    expect(startCuratorRun).toHaveBeenCalledTimes(1);
    expect(startEventModeRun).toHaveBeenCalledTimes(1);
  });

  it("reuses a running run when only live BPM metadata changes", async () => {
    let version: "steady" | "slow" = "steady";
    const startCuratorRun = vi.fn(() => curatorRun("curator_one"));
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () =>
        trackProviderStatus(
          version === "steady"
            ? {
                bpm: 124.1,
                contextSummary:
                  "steady dancefloor pulse, club crowd visual cues",
                contextSource: "metadata",
                lyricsSummary: "",
              }
            : {
                bpm: 120.7,
                contextSummary: "slower warm-up groove, club crowd visual cues",
                contextSource: "metadata",
                lyricsSummary: "",
              },
        ),
      startCuratorRun,
      getCuratorRun: () => curatorRun("curator_one"),
      cancelCuratorRun: () => null,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun: () => null,
    });

    const first = await queue.start({ includeAi: false, maxTracks: 2 });
    version = "slow";
    const second = await queue.start({ includeAi: false, maxTracks: 2 });

    expect(second.id).toBe(first.id);
    expect(startCuratorRun).toHaveBeenCalledTimes(1);
  });

  it("starts a new run after an identical run has completed", async () => {
    let curatorStatus: CuratorRunStatus["status"] = "running";
    let eventStatus: EventModeRunStatus["status"] = "running";
    const startCuratorRun = vi.fn(() => curatorRun("curator_one"));
    const startEventModeRun = vi.fn(() => eventRun("event_one"));
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun,
      getCuratorRun: () => ({
        ...curatorRun("curator_one"),
        summary: {
          candidate_status_counts: { ready: 1, selected: 1 },
          candidates_selected: 1,
          downloads_attempted: 1,
          ready_asset_ids: ["asset_curator_one"],
          ready_assets: 12,
        },
        status: curatorStatus,
      }),
      cancelCuratorRun: () => null,
      startEventModeRun,
      getEventModeRun: () => ({
        ...eventRun("event_one"),
        assetIds: ["asset_ai_one"],
        jobIds: ["ai_job_one"],
        status: eventStatus,
      }),
      cancelEventModeRun: () => null,
    });
    const request = { includeAi: true, maxTracks: 1, mock: true };
    const first = await queue.start(request);

    curatorStatus = "completed";
    eventStatus = "completed";
    expect(queue.get(first.id)?.status).toBe("completed");

    const second = await queue.start(request);

    expect(second.id).not.toBe(first.id);
    expect(startCuratorRun).toHaveBeenCalledTimes(2);
    expect(startEventModeRun).toHaveBeenCalledTimes(2);
  });

  it("maps song metadata to curated discovery profiles", async () => {
    const startCuratorRun = vi.fn((request) => ({
      ...curatorRun("curator_one"),
      style: request.style,
    }));
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () =>
        trackProviderStatus({
          contextSummary: "retro tunnel drive through a neon city",
          genre: "Deep House",
          lyricsSummary: "retro tunnel drive through a neon city",
        }),
      startCuratorRun,
      getCuratorRun: () => curatorRun("curator_one"),
      cancelCuratorRun: () => null,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun: () => null,
    });

    await queue.start({ includeAi: false, maxTracks: 1 });

    expect(startCuratorRun.mock.calls[0]?.[0]).toMatchObject({
      style: "house+urban+retro+tunnel+abstract+crowd",
    });
  });

  it("notifies once when child runs settle", async () => {
    let curatorStatus: CuratorRunStatus["status"] = "running";
    let eventStatus: EventModeRunStatus["status"] = "running";
    const onRunSettled = vi.fn();
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun: () => curatorRun("curator_one"),
      getCuratorRun: () => ({
        ...curatorRun("curator_one"),
        summary: {
          candidate_status_counts: { ready: 1, selected: 1 },
          candidates_selected: 1,
          downloads_attempted: 1,
          ready_asset_ids: ["asset_curator_one"],
          ready_assets: 12,
        },
        status: curatorStatus,
      }),
      cancelCuratorRun: () => null,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => ({
        ...eventRun("event_one"),
        assetIds: ["asset_ai_one"],
        jobIds: ["ai_job_one"],
        status: eventStatus,
      }),
      cancelEventModeRun: () => null,
      onRunSettled,
      pollIntervalMs: 10,
    });
    const run = await queue.start({ includeAi: true, maxTracks: 1 });

    expect(run.status).toBe("running");
    expect(onRunSettled).not.toHaveBeenCalled();

    curatorStatus = "completed";
    eventStatus = "completed";

    expect(queue.get(run.id)?.status).toBe("completed");
    expect(queue.get(run.id)?.tasks[0]).toMatchObject({
      curatorAssetIds: ["asset_curator_one"],
      curatorSummary: {
        candidates_selected: 1,
        downloads_attempted: 1,
        ready_asset_ids: ["asset_curator_one"],
        ready_assets: 12,
      },
      eventAssetIds: ["asset_ai_one"],
      eventJobIds: ["ai_job_one"],
      curatorStatus: "completed",
      eventStatus: "completed",
    });
    expect(onRunSettled).toHaveBeenCalledTimes(1);
  });

  it("notifies when a source completes before the full run settles", async () => {
    let curatorStatus: CuratorRunStatus["status"] = "running";
    let eventStatus: EventModeRunStatus["status"] = "running";
    const onTaskSourceCompleted = vi.fn();
    const onRunSettled = vi.fn();
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun: () => curatorRun("curator_one"),
      getCuratorRun: () => ({
        ...curatorRun("curator_one"),
        summary: {
          ready_asset_ids: ["asset_curator_one"],
        },
        status: curatorStatus,
      }),
      cancelCuratorRun: () => null,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => ({
        ...eventRun("event_one"),
        assetIds: ["asset_ai_one"],
        jobIds: ["ai_job_one"],
        status: eventStatus,
      }),
      cancelEventModeRun: () => null,
      onRunSettled,
      onTaskSourceCompleted,
    });
    const run = await queue.start({ includeAi: true, maxTracks: 1 });

    eventStatus = "completed";
    expect(queue.get(run.id)).toMatchObject({ status: "running" });
    expect(onTaskSourceCompleted).toHaveBeenCalledTimes(1);
    expect(onTaskSourceCompleted).toHaveBeenLastCalledWith({
      run: expect.objectContaining({ id: run.id, status: "running" }),
      task: expect.objectContaining({
        eventAssetIds: ["asset_ai_one"],
        eventStatus: "completed",
      }),
      source: "event",
    });
    expect(queue.get(run.id)).toMatchObject({ status: "running" });
    expect(onTaskSourceCompleted).toHaveBeenCalledTimes(1);
    expect(onRunSettled).not.toHaveBeenCalled();

    curatorStatus = "completed";
    expect(queue.get(run.id)).toMatchObject({ status: "completed" });
    expect(onTaskSourceCompleted).toHaveBeenCalledTimes(2);
    expect(onTaskSourceCompleted).toHaveBeenLastCalledWith({
      run: expect.objectContaining({ id: run.id, status: "running" }),
      task: expect.objectContaining({
        curatorAssetIds: ["asset_curator_one"],
        curatorStatus: "completed",
      }),
      source: "curator",
    });
    expect(onRunSettled).toHaveBeenCalledTimes(1);
  });

  it("completes when one source succeeds and another source fails", async () => {
    const onRunSettled = vi.fn();
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun: () => curatorRun("curator_one"),
      getCuratorRun: () => ({
        ...curatorRun("curator_one"),
        error: "curator_job_timeout",
        status: "error",
      }),
      cancelCuratorRun: () => null,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => ({
        ...eventRun("event_one"),
        assetIds: ["asset_ai_one"],
        jobIds: ["ai_job_one"],
        status: "completed",
      }),
      cancelEventModeRun: () => null,
      onRunSettled,
    });
    const run = await queue.start({ includeAi: true, maxTracks: 1 });
    const completed = queue.get(run.id);

    expect(completed).toMatchObject({ status: "completed" });
    expect(completed?.tasks[0]).toMatchObject({
      curatorStatus: "error",
      eventAssetIds: ["asset_ai_one"],
      eventStatus: "completed",
    });
    expect(onRunSettled).toHaveBeenCalledWith(
      expect.objectContaining({ status: "completed" }),
    );
  });

  it("errors when no source succeeds for a requested track", async () => {
    const queue = new TrackPregenerationQueue({
      getTrackProviderStatus: async () => trackProviderStatus(),
      startCuratorRun: () => curatorRun("curator_one"),
      getCuratorRun: () => ({
        ...curatorRun("curator_one"),
        error: "curator_job_timeout",
        status: "error",
      }),
      cancelCuratorRun: () => null,
      startEventModeRun: () => eventRun("event_one"),
      getEventModeRun: () => eventRun("event_one"),
      cancelEventModeRun: () => null,
    });
    const run = await queue.start({ includeAi: false, maxTracks: 1 });

    expect(queue.get(run.id)).toMatchObject({ status: "error" });
  });
});
