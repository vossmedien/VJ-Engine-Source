import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventSetDatabase } from "./eventSetDatabase";
import type { EventSetSummary, EventSetVersion } from "./eventSetContracts";
import type { EventModeRunRequest } from "./aiVideoJobs";
import type { CuratorRunRequest, CuratorRunStatus } from "./curatorJobs";
import { EventSetPreparationQueue } from "./eventSetPreparationQueue";
import { EventSetPreparationStore } from "./eventSetPreparationStore";
import { DatabaseSync } from "./sqliteDatabase";

const roots: string[] = [];
const setId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true });
});

describe("EventSetPreparationQueue", () => {
  it("runs discovery durably and completes only after local coverage exists", async () => {
    const fixture = createFixture(["musicbrainz"]);
    let linked = false;
    const queue = new EventSetPreparationQueue({
      store: fixture.store,
      startDiscovery: vi.fn(() => discoveryRun("running")),
      getDiscovery: vi.fn(() => {
        if (!linked) {
          fixture.link();
          linked = true;
        }
        return discoveryRun("completed");
      }),
      cancelDiscovery: vi.fn(() => null),
      startAi: vi.fn(() => aiRun("error")),
      getAi: vi.fn(() => aiRun("error")),
      cancelAi: vi.fn(() => null),
      pollIntervalMs: 1,
    });
    const job = queue.start({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 1, poolTarget: 1 },
    });

    await waitFor(() => queue.get(job.id)?.status === "ready");
    expect(queue.get(job.id)).toMatchObject({
      status: "ready",
      readyTracks: 1,
      poolReady: 1,
      offlineReady: true,
      tasks: [
        expect.objectContaining({
          status: "ready",
          linkedVisualCount: 1,
          discoveryRunId: "curator-1",
        }),
      ],
    });
    queue.dispose();
  });

  it("continues free discovery until the shared pool reaches its target", async () => {
    const fixture = createFixture(["musicbrainz"]);
    fixture.link();
    let addedPoolAsset = false;
    const startDiscovery = vi.fn((request: CuratorRunRequest) => {
      void request;
      return discoveryRun("running", "pool-run-1");
    });
    const queue = new EventSetPreparationQueue({
      store: fixture.store,
      startDiscovery,
      getDiscovery: () => {
        if (!addedPoolAsset) {
          fixture.addPoolAsset("asset-pool-b");
          addedPoolAsset = true;
        }
        return discoveryRun("completed", "pool-run-1");
      },
      cancelDiscovery: () => null,
      startAi: () => aiRun("error"),
      getAi: () => aiRun("error"),
      cancelAi: () => null,
      pollIntervalMs: 1,
    });
    const job = queue.start({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 1, poolTarget: 2 },
    });

    await waitFor(() => queue.get(job.id)?.status === "ready");
    expect(startDiscovery).toHaveBeenCalledTimes(1);
    expect(startDiscovery.mock.calls[0]?.[0].sourceMetadata).toMatchObject({
      operation_scope: "event-set-pool",
      event_set_id: setId,
      pool_attempt: 1,
    });
    expect(startDiscovery.mock.calls[0]?.[0].sourceMetadata).not.toHaveProperty(
      "track_links",
    );
    expect(startDiscovery.mock.calls[0]?.[0].minQualityScore).toBe(0.45);
    expect(queue.get(job.id)).toMatchObject({
      poolReady: 2,
      poolAttempts: 1,
      poolRunId: null,
      offlineReady: true,
    });
    queue.dispose();
  });

  it("prefers a ready library asset only after the first track visual", async () => {
    const fixture = createFixture(["musicbrainz"]);
    fixture.link();
    const startDiscovery = vi.fn((request: CuratorRunRequest) => {
      void request;
      return discoveryRun("running");
    });
    const queue = new EventSetPreparationQueue({
      store: fixture.store,
      startDiscovery,
      getDiscovery: () => discoveryRun("running"),
      cancelDiscovery: () => null,
      startAi: () => aiRun("error"),
      getAi: () => aiRun("error"),
      cancelAi: () => null,
      pollIntervalMs: 1,
    });
    const job = queue.start({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 2, poolTarget: 1 },
    });

    try {
      await waitFor(() => startDiscovery.mock.calls.length === 1);
      expect(startDiscovery.mock.calls[0]?.[0].sourceMetadata).toMatchObject({
        prefer_ready_library_asset: true,
        max_track_links_per_asset: 4,
        track_links: [
          {
            canonicalTrackId: "track:a",
            source: "event-set",
            matchScore: 100,
          },
        ],
      });
      queue.cancel(job.id);
    } finally {
      queue.dispose();
    }
  });

  it("cancels an active shared-pool discovery run", async () => {
    const fixture = createFixture(["musicbrainz"]);
    fixture.link();
    const cancelDiscovery = vi.fn(() =>
      discoveryRun("cancelled", "pool-run-1"),
    );
    const queue = new EventSetPreparationQueue({
      store: fixture.store,
      startDiscovery: () => discoveryRun("running", "pool-run-1"),
      getDiscovery: () => discoveryRun("running", "pool-run-1"),
      cancelDiscovery,
      startAi: () => aiRun("error"),
      getAi: () => aiRun("error"),
      cancelAi: () => null,
      pollIntervalMs: 1,
    });
    const job = queue.start({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 1, poolTarget: 2 },
    });
    await waitFor(() => queue.get(job.id)?.poolRunId === "pool-run-1");

    expect(queue.cancel(job.id)).toMatchObject({ status: "cancelled" });
    expect(cancelDiscovery).toHaveBeenCalledWith("pool-run-1");
    queue.dispose();
  });

  it("ends as partial after bounded pool discovery is exhausted", async () => {
    const fixture = createFixture(["musicbrainz"]);
    fixture.link();
    let runCount = 0;
    const startDiscovery = vi.fn(() => {
      runCount += 1;
      return discoveryRun("completed", `pool-run-${runCount}`);
    });
    const queue = new EventSetPreparationQueue({
      store: fixture.store,
      startDiscovery,
      getDiscovery: (id) => discoveryRun("completed", id),
      cancelDiscovery: () => null,
      startAi: () => aiRun("error"),
      getAi: () => aiRun("error"),
      cancelAi: () => null,
      pollIntervalMs: 1,
    });
    const job = queue.start({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 1, poolTarget: 2 },
    });

    try {
      await waitFor(() => queue.get(job.id)?.status === "partial", 10_000);
      expect(startDiscovery).toHaveBeenCalledTimes(12);
      expect(queue.get(job.id)).toMatchObject({
        status: "partial",
        poolAttempts: 12,
        poolReady: 1,
        offlineReady: false,
      });
    } finally {
      queue.dispose();
    }
  }, 15_000);

  it("cancels an active child and persists cancellation", async () => {
    const fixture = createFixture(["musicbrainz"]);
    const cancelDiscovery = vi.fn(() => discoveryRun("cancelled"));
    const queue = new EventSetPreparationQueue({
      store: fixture.store,
      startDiscovery: () => discoveryRun("running"),
      getDiscovery: () => discoveryRun("running"),
      cancelDiscovery,
      startAi: () => aiRun("error"),
      getAi: () => aiRun("error"),
      cancelAi: () => null,
      pollIntervalMs: 1,
    });
    const job = queue.start({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 1, poolTarget: 1 },
    });
    await waitFor(() => Boolean(queue.get(job.id)?.tasks[0]?.discoveryRunId));

    expect(queue.cancel(job.id)).toMatchObject({ status: "cancelled" });
    expect(cancelDiscovery).toHaveBeenCalledWith("curator-1");
    queue.dispose();
  });

  it("keeps Spotify-only metadata out of AI prompts while retaining local linkage", async () => {
    const fixture = createFixture(["spotify"]);
    let linked = false;
    const startAi = vi.fn((value: EventModeRunRequest) => {
      void value;
      return aiRun("running");
    });
    const queue = new EventSetPreparationQueue({
      store: fixture.store,
      startDiscovery: () => discoveryRun("error"),
      getDiscovery: () => discoveryRun("error"),
      cancelDiscovery: () => null,
      startAi,
      getAi: () => {
        if (!linked) {
          fixture.link("ai-google");
          linked = true;
        }
        return aiRun("completed");
      },
      cancelAi: () => null,
      pollIntervalMs: 1,
    });
    const job = queue.start({
      eventSetId: setId,
      versionId,
      config: {
        targetPerTrack: 1,
        poolTarget: 1,
        includeDiscovery: false,
        includeAi: true,
        aiBudgetUsd: 100,
        aiCostConfirmed: true,
      },
    });

    await waitFor(() => queue.get(job.id)?.status === "ready");
    const request = startAi.mock.calls[0]?.[0];
    expect(request).toMatchObject({
      note: "Bright movement",
      confirmedCost: true,
      trackContext: {},
    });
    expect(
      (request?.trackContext as Record<string, unknown>).trackId,
    ).toBeUndefined();
    expect(
      (request?.trackContext as Record<string, unknown>).title,
    ).toBeUndefined();
    expect(
      (request?.trackContext as Record<string, unknown>).artist,
    ).toBeUndefined();
    queue.dispose();
  });

  it("stops only the AI source after a provider quota block", async () => {
    const fixture = createFixture(["musicbrainz"], 2);
    const startAi = vi.fn(() => aiRun("running"));
    const queue = new EventSetPreparationQueue({
      store: fixture.store,
      startDiscovery: () => discoveryRun("error"),
      getDiscovery: () => discoveryRun("error"),
      cancelDiscovery: () => null,
      startAi,
      getAi: () => aiRun("error", "RESOURCE_EXHAUSTED quota"),
      cancelAi: () => null,
      pollIntervalMs: 1,
    });
    const job = queue.start({
      eventSetId: setId,
      versionId,
      config: {
        includeDiscovery: false,
        includeAi: true,
        aiBudgetUsd: 100,
        aiCostConfirmed: true,
      },
    });

    await waitFor(() => queue.get(job.id)?.status !== "running");
    expect(startAi).toHaveBeenCalledTimes(1);
    expect(queue.get(job.id)?.errorCode).toBe("AI_PROVIDER_QUOTA");
    queue.dispose();
  });

  it("retries incomplete discovery with normalized quality and varied queries", async () => {
    const fixture = createFixture(["musicbrainz"]);
    let runCount = 0;
    const startDiscovery = vi.fn((request) => {
      void request;
      runCount += 1;
      return discoveryRun("completed", `curator-${runCount}`);
    });
    const queue = new EventSetPreparationQueue({
      store: fixture.store,
      startDiscovery,
      getDiscovery: (id) => {
        if (id === "curator-2") fixture.link();
        return discoveryRun("completed", id);
      },
      cancelDiscovery: () => null,
      startAi: () => aiRun("error"),
      getAi: () => aiRun("error"),
      cancelAi: () => null,
      pollIntervalMs: 1,
    });
    const job = queue.start({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 1, poolTarget: 1 },
    });

    await waitFor(() => queue.get(job.id)?.status === "ready");
    expect(startDiscovery).toHaveBeenCalledTimes(2);
    expect(startDiscovery.mock.calls[0]?.[0].minQualityScore).toBe(0.6);
    expect(startDiscovery.mock.calls[0]?.[0].style).not.toBe(
      startDiscovery.mock.calls[1]?.[0].style,
    );
    expect(queue.get(job.id)?.tasks[0]?.attempts).toBe(2);
    queue.dispose();
  });

  it("processes two preparation tasks concurrently without early completion", async () => {
    const fixture = createFixture(["musicbrainz"], 2);
    let released = false;
    let runCount = 0;
    const startDiscovery = vi.fn(() => {
      runCount += 1;
      return discoveryRun("running", `curator-${runCount}`);
    });
    const queue = new EventSetPreparationQueue({
      store: fixture.store,
      startDiscovery,
      getDiscovery: (id) =>
        discoveryRun(released ? "completed" : "running", id),
      cancelDiscovery: () => null,
      startAi: () => aiRun("error"),
      getAi: () => aiRun("error"),
      cancelAi: () => null,
      maxConcurrentTasks: 2,
      pollIntervalMs: 1,
    });
    const job = queue.start({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 1, poolTarget: 1 },
    });

    await waitFor(() => startDiscovery.mock.calls.length === 2);
    expect(queue.get(job.id)?.status).toBe("running");
    fixture.link("pexels", "track:a");
    fixture.link("pexels", "track:b");
    released = true;

    await waitFor(() => queue.get(job.id)?.status === "ready");
    expect(queue.get(job.id)?.readyTracks).toBe(2);
    queue.dispose();
  });
});

function createFixture(metadataProvenance: string[], trackCount = 1) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "event-prep-queue-"));
  roots.push(root);
  const databasePath = path.join(root, "library.sqlite3");
  const assetPath = path.join(root, "asset.mp4");
  fs.writeFileSync(assetPath, "video");
  const database = new DatabaseSync(databasePath);
  database.exec(`
    CREATE TABLE assets (
      id TEXT PRIMARY KEY, source_path TEXT NOT NULL, proxy_path TEXT,
      provider_id TEXT NOT NULL,
      status TEXT NOT NULL, duplicate_of TEXT, quality_score REAL DEFAULT 0,
      score REAL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  database
    .prepare(
      `
    INSERT INTO assets (
      id, source_path, proxy_path, provider_id, status, quality_score
    ) VALUES ('asset-a', ?, ?, 'library', 'ready', 90)
  `,
    )
    .run(assetPath, assetPath);
  database.close();
  const eventSets = new EventSetDatabase(root);
  eventSets.save(summary(trackCount), version(metadataProvenance, trackCount));
  return {
    store: new EventSetPreparationStore(databasePath),
    addPoolAsset(assetId: string) {
      const file = path.join(root, `${assetId}.mp4`);
      fs.writeFileSync(file, "video");
      const connection = new DatabaseSync(databasePath);
      connection
        .prepare(
          `
          INSERT INTO assets (
            id, source_path, proxy_path, provider_id, status, quality_score
          ) VALUES (?, ?, ?, 'pexels', 'ready', 90)
        `,
        )
        .run(assetId, file, file);
      connection.close();
    },
    link(source = "pexels", track = "track:a") {
      const connection = new DatabaseSync(databasePath);
      connection
        .prepare(
          `
        INSERT OR IGNORE INTO visual_asset_links
          (canonical_track_id, asset_id, source) VALUES (?, 'asset-a', ?)
      `,
        )
        .run(track, source);
      connection.close();
    },
  };
}

function summary(trackCount: number): EventSetSummary {
  return {
    id: setId,
    title: "Party",
    vjBrief: "Bright movement",
    status: "PUBLISHED",
    versionId,
    versionNumber: 1,
    trackCount,
    contentHash: "a".repeat(64),
    publishedAt: "2026-07-14T12:00:00.000Z",
    updatedAt: "2026-07-14T12:00:00.000Z",
  };
}

function version(
  metadataProvenance: string[],
  trackCount: number,
): EventSetVersion {
  return {
    contractVersion: 1,
    id: versionId,
    eventSetId: setId,
    versionNumber: 1,
    status: "PUBLISHED",
    sourceType: "playlist",
    sourceRefId: "source",
    prompt: null,
    vjBrief: "Bright movement",
    trackCount,
    contentHash: "a".repeat(64),
    publishedAt: "2026-07-14T12:00:00.000Z",
    tracks: Array.from({ length: trackCount }, (_, position) => ({
      id: `${position + 3}3333333-3333-4333-8333-333333333333`,
      position,
      canonicalKey: `track:${String.fromCharCode(97 + position)}`,
      recordingMbid: null,
      isrcs: [],
      trackName: "Spotify Title",
      artistName: "Spotify Artist",
      albumName: null,
      originalYear: null,
      durationMs: 180_000,
      providerRefs: {},
      metadataProvenance,
    })),
  };
}

function discoveryRun(
  status: "running" | "completed" | "error" | "cancelled",
  id = "curator-1",
): CuratorRunStatus {
  return {
    id,
    status,
    style: "party",
    providers: ["pexels"],
    createdAt: "2026-07-14T12:00:00.000Z",
  };
}

function aiRun(status: "running" | "completed" | "error", error?: string) {
  return {
    id: "ai-1",
    status,
    presetIds: ["open" as const],
    prompts: [],
    jobIds: [],
    trackContext: {},
    seconds: 8,
    mock: false,
    estimatedCostUsd: 1,
    createdAt: "2026-07-14T12:00:00.000Z",
    error,
  };
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 10_000,
): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
