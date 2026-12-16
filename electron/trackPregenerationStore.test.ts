import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CuratorRunRequest, CuratorRunStatus } from "./curatorJobs";
import { TrackPregenerationQueue } from "./trackPregenerationQueue";
import { SqliteTrackPregenerationStore } from "./trackPregenerationStore";
import { liveSourceFixture } from "./trackProviderTestFixtures";
import { DatabaseSync } from "./sqliteDatabase";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true });
});

describe("SqliteTrackPregenerationStore", () => {
  it("restores a running discovery queue after an application restart", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-track-prep-"));
    roots.push(root);
    const firstStart = vi.fn(() => childRun("discovery-before-restart"));
    const first = queue(root, firstStart);
    const started = await first.start({ includeAi: false, maxTracks: 2 });

    expect(started.tasks.map((task) => task.curatorStatus)).toEqual([
      "running",
      "queued",
    ]);

    const resumedStart = vi.fn(() => childRun("discovery-after-restart"));
    const restored = queue(root, resumedStart).get(started.id);

    expect(restored?.status).toBe("running");
    expect(restored?.tasks.map((task) => task.curatorStatus)).toEqual([
      "running",
      "queued",
    ]);
    expect(resumedStart).toHaveBeenCalledTimes(1);
  });

  it("defers locked writes without crashing and flushes them durably", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-track-prep-lock-"));
    roots.push(root);
    const store = new SqliteTrackPregenerationStore(root, {
      busyTimeoutMs: 5,
      retryDelayMs: 5,
    });
    const lock = new DatabaseSync(path.join(root, "library.sqlite3"));
    lock.exec("BEGIN IMMEDIATE");
    const started = await queue(
      root,
      vi.fn(() => childRun("locked-run")),
      store,
    ).start({ includeAi: false, maxTracks: 1 });

    expect(started.status).toBe("running");
    expect(
      fs.existsSync(path.join(root, "track-pregeneration-pending.json")),
    ).toBe(true);
    lock.exec("ROLLBACK");
    lock.close();

    await vi.waitFor(() => {
      expect(
        fs.existsSync(path.join(root, "track-pregeneration-pending.json")),
      ).toBe(false);
    });
    const restored = new SqliteTrackPregenerationStore(root).list();
    expect(restored.some((entry) => entry.run.id === started.id)).toBe(true);
  });
});

function queue(
  root: string,
  startCuratorRun: (request: CuratorRunRequest) => CuratorRunStatus,
  store = new SqliteTrackPregenerationStore(root),
) {
  return new TrackPregenerationQueue({
    store,
    getTrackProviderStatus: async () => ({
      curatorLive: liveSourceFixture({
        currentTrack: track("one", "Track One", "current"),
        upcomingTracks: [track("two", "Track Two", "queue")],
      }),
      manualSetlist: {
        id: "manual-setlist",
        activeIndex: null,
        activeTrack: null,
        configured: false,
        count: 0,
        sourceLabel: "",
        tracks: [],
      },
      shazamkit: {
        id: "shazamkit",
        appServiceConfigured: false,
        appServiceStatusSource: "unknown",
        appServiceStatus: "unknown",
        available: false,
        canAttemptRecognition: false,
        bundleId: "de.vossmedien.vjengine",
        configured: false,
        helperInstalled: false,
        mode: "unsupported-platform",
        note: "",
        requiredAppService: "ShazamKit",
      },
      songContexts: [
        context("one", "Track One", 0),
        context("two", "Track Two", 1),
      ],
    }),
    startCuratorRun,
    getCuratorRun: () => null,
    cancelCuratorRun: () => null,
    startEventModeRun: () => eventRun(),
    getEventModeRun: () => null,
    cancelEventModeRun: () => null,
  });
}

function track(id: string, title: string, source: "current" | "queue") {
  return {
    id,
    providerId: "playlist-curator" as const,
    source,
    title,
    artists: ["DJ Test"],
  };
}

function context(trackId: string, title: string, position: number) {
  return {
    id: `context-${trackId}`,
    trackId,
    providerId: "playlist-curator" as const,
    source: position === 0 ? ("current" as const) : ("queue" as const),
    position,
    title,
    artist: "DJ Test",
    contextSource: "metadata" as const,
    contextSummary: `${title} by DJ Test`,
    lyricsSummary: "",
    searchTerm: title,
    summary: title,
  };
}

function childRun(id: string) {
  return {
    id,
    status: "running" as const,
    style: "club",
    providers: ["youtube"],
    createdAt: new Date().toISOString(),
  };
}

function eventRun() {
  return {
    id: "unused-event",
    status: "running" as const,
    presetIds: ["open" as const],
    prompts: [],
    jobIds: [],
    trackContext: {},
    seconds: 8,
    mock: true,
    estimatedCostUsd: 0,
    createdAt: new Date().toISOString(),
  };
}
