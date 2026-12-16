import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  EventSetCuratorApi,
  EventSetPreparationQueuePort,
} from "./eventSetApplicationContracts";
import { EventSetDatabase } from "./eventSetDatabase";
import type {
  EventSetPreparationUpdate,
  EventSetSummary,
  EventSetVersion,
  SpotifyLiveStatus,
} from "./eventSetContracts";
import type { EventSetPreparationJob } from "./eventSetDomain";
import { EventSetRuntime } from "./eventSetRuntime";

const roots: string[] = [];
const setId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true });
});

describe("EventSetRuntime", () => {
  it("syncs immutable snapshots with ETags and keeps manual navigation offline", async () => {
    const { client, database, queue } = fixture();
    const runtime = new EventSetRuntime({
      client,
      database,
      preparationQueue: queue,
      appVersion: "1.0.0",
    });

    await runtime.sync();
    await runtime.sync();
    expect(client.getInputs).toEqual([
      expect.objectContaining({ etag: undefined }),
      expect.objectContaining({ etag: '"set-v1"' }),
    ]);
    expect(runtime.activate({ eventSetId: setId, versionId })).toMatchObject({
      current: { title: "Track A", matchQuality: "manual" },
      next: { title: "Track B" },
    });
    expect(runtime.manualStep(1)).toMatchObject({
      current: { title: "Track B" },
      next: null,
    });
  });

  it("polls Spotify with one in-flight request and maps current and next exactly", async () => {
    vi.useFakeTimers();
    const { client, database, queue } = fixture();
    await seed(database, client);
    const preloaded: string[] = [];
    const runtime = new EventSetRuntime({
      client,
      database,
      preparationQueue: queue,
      appVersion: "1.0.0",
      onPreloadTrack: (id) => preloaded.push(id),
      activePollMs: 2_000,
    });
    runtime.activate({ eventSetId: setId, versionId, mode: "spotify-live" });
    runtime.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(client.liveCalls).toBe(1);
    expect(runtime.status()).toMatchObject({
      current: {
        title: "Track A",
        matchQuality: "exact",
        source: "spotify-live",
      },
      next: { title: "Track B", matchQuality: "exact" },
      remainingTrackMs: 150_000,
    });
    expect(preloaded).toContain("track:b");
    await vi.advanceTimersByTimeAsync(1_999);
    expect(client.liveCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(client.liveCalls).toBe(2);
    runtime.stop();
  });

  it("writes aggregate and chunked track status without local paths", async () => {
    const { client, database, queue } = fixture();
    const runtime = new EventSetRuntime({
      client,
      database,
      preparationQueue: queue,
      appVersion: "1.0.0",
    });
    const job = preparationJob();
    job.tasks[0]!.sourceKinds = [
      "youtube:library-fallback",
      "internal-unknown",
    ];
    runtime.preparationUpdated(job);
    await runtime.flushPreparationSync();

    expect(client.aggregateUpdates).toEqual([
      expect.objectContaining({
        eventSetId: setId,
        update: expect.objectContaining({ offlineReady: true, revision: 4 }),
      }),
    ]);
    expect(client.trackUpdates).toHaveLength(1);
    expect(client.trackUpdates[0]).toMatchObject({
      tracks: [
        expect.objectContaining({ sourceKinds: ["library", "youtube"] }),
      ],
    });
    expect(JSON.stringify(client.trackUpdates)).not.toContain("/Users/");
  });

  it("clears a stale preparation error after the next successful status update", async () => {
    const { client, database, queue } = fixture();
    const runtime = new EventSetRuntime({
      client,
      database,
      preparationQueue: queue,
      appVersion: "1.0.0",
    });
    client.preparationFailures = 1;

    runtime.preparationUpdated(preparationJob());
    await runtime.flushPreparationSync();
    expect(runtime.status().error).toBe("temporary_preparation_failure");

    runtime.preparationUpdated(preparationJob());
    await runtime.flushPreparationSync();
    expect(runtime.status().error).toBeNull();
  });

  it("coalesces queued preparation revisions while a server write is active", async () => {
    const { client, database, queue } = fixture();
    const runtime = new EventSetRuntime({
      client,
      database,
      preparationQueue: queue,
      appVersion: "1.0.0",
    });
    let releaseWrite: () => void = () => undefined;
    client.preparationBlock = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const first = preparationJob();
    const second = { ...preparationJob(), revision: 5 };
    const latest = { ...preparationJob(), revision: 6 };

    runtime.preparationUpdated(first);
    await vi.waitFor(() => expect(client.preparationStarts).toBe(1));
    runtime.preparationUpdated(second);
    runtime.preparationUpdated(latest);
    releaseWrite();
    await runtime.flushPreparationSync();

    expect(
      client.aggregateUpdates.map(
        ({ update }) => (update as EventSetPreparationUpdate).revision,
      ),
    ).toEqual([4, 6]);
  });

  it("caches and compacts the active preparation for renderer status", async () => {
    const { client, database, queue } = fixture();
    await seed(database, client);
    queue.jobs = [preparationJob()];
    const runtime = new EventSetRuntime({
      client,
      database,
      preparationQueue: queue,
      appVersion: "1.0.0",
    });
    runtime.activate({ eventSetId: setId, versionId });

    const first = runtime.status().preparation;
    const second = runtime.status().preparation;

    expect(first).toMatchObject({ id: "eventprep-1", revision: 4 });
    expect(first).not.toHaveProperty("tasks");
    expect(second).toEqual(first);
    expect(queue.listCalls).toBe(1);
  });

  it("removes unpublished cached sets after a complete successful sync", async () => {
    const { client, database, queue } = fixture();
    const runtime = new EventSetRuntime({
      client,
      database,
      preparationQueue: queue,
      appVersion: "1.0.0",
    });
    await runtime.sync();
    runtime.activate({ eventSetId: setId, versionId });
    client.eventSets = [];

    await runtime.sync();

    expect(runtime.status()).toMatchObject({
      sets: [],
      state: { activeEventSetId: null, activeVersionId: null, mode: "manual" },
      current: null,
      next: null,
    });
    expect(queue.discardedEventSetIds).toEqual([setId]);
  });

  it("keeps the cache when the remote listing is not fully paginated", async () => {
    const { client, database, queue } = fixture();
    const runtime = new EventSetRuntime({
      client,
      database,
      preparationQueue: queue,
      appVersion: "1.0.0",
    });
    await runtime.sync();
    client.eventSets = [];
    client.nextCursor = "more";

    await runtime.sync();

    expect(runtime.status().sets).toHaveLength(1);
    expect(queue.discardedEventSetIds).toEqual([]);
  });

  it("keeps the offline cache when listing the server fails", async () => {
    const { client, database, queue } = fixture();
    const runtime = new EventSetRuntime({
      client,
      database,
      preparationQueue: queue,
      appVersion: "1.0.0",
    });
    await runtime.sync();
    client.listError = new Error("offline");

    await expect(runtime.sync()).rejects.toThrow("offline");

    expect(runtime.status().sets).toHaveLength(1);
    expect(queue.discardedEventSetIds).toEqual([]);
  });
});

class FakeClient implements EventSetCuratorApi {
  getInputs: Array<{ eventSetId: string; versionId: string; etag?: string }> =
    [];
  liveCalls = 0;
  aggregateUpdates: Array<{ eventSetId: string; update: unknown }> = [];
  trackUpdates: unknown[] = [];
  preparationFailures = 0;
  preparationStarts = 0;
  preparationBlock: Promise<void> | null = null;
  eventSets: EventSetSummary[] = [summary()];
  nextCursor: string | null = null;
  listError: Error | null = null;

  status() {
    return {
      connected: true,
      baseUrl: "https://curator.example",
      deviceId: "vj-test",
      deviceName: "Test Mac",
      scopes: [
        "event-sets:read",
        "event-preparations:write",
        "spotify-live:read",
        "spotify-playback:control",
      ],
      spotifyLiveEnabled: true,
    };
  }
  connectionUrl() {
    return "https://curator.example/connect";
  }
  async completeConnection() {
    return this.status();
  }
  async disconnect() {
    return undefined;
  }
  async listEventSets() {
    if (this.listError) throw this.listError;
    return {
      contractVersion: 1 as const,
      eventSets: this.eventSets,
      nextCursor: this.nextCursor,
    };
  }
  async getEventSet(input: {
    eventSetId: string;
    versionId: string;
    etag?: string;
  }) {
    this.getInputs.push(input);
    return input.etag
      ? { version: null, etag: input.etag, notModified: true }
      : { version: version(), etag: '"set-v1"', notModified: false };
  }
  async spotifyLive(): Promise<SpotifyLiveStatus> {
    this.liveCalls += 1;
    return liveStatus();
  }
  async spotifyCommand() {
    return undefined;
  }
  async updatePreparation(eventSetId: string, update: unknown) {
    this.preparationStarts += 1;
    await this.preparationBlock;
    if (this.preparationFailures > 0) {
      this.preparationFailures -= 1;
      throw new Error("temporary_preparation_failure");
    }
    this.aggregateUpdates.push({ eventSetId, update });
  }
  async updateTrackPreparations(input: unknown) {
    this.trackUpdates.push(input);
  }
}

class FakeQueue implements EventSetPreparationQueuePort {
  jobs: EventSetPreparationJob[] = [];
  listCalls = 0;
  discardedEventSetIds: string[] = [];
  start() {
    const job = preparationJob();
    this.jobs = [job];
    return job;
  }
  list() {
    this.listCalls += 1;
    return this.jobs;
  }
  cancel() {
    return null;
  }
  discardEventSets(eventSetIds: string[]) {
    this.discardedEventSetIds.push(...eventSetIds);
  }
  resume() {
    return preparationJob();
  }
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "event-runtime-"));
  roots.push(root);
  return {
    client: new FakeClient(),
    database: new EventSetDatabase(root),
    queue: new FakeQueue(),
  };
}

async function seed(
  database: EventSetDatabase,
  client: FakeClient,
): Promise<void> {
  const response = await client.getEventSet({ eventSetId: setId, versionId });
  database.save(summary(), response.version!, response.etag);
}

function summary(): EventSetSummary {
  return {
    id: setId,
    title: "Party",
    vjBrief: "Bright movement",
    status: "PUBLISHED",
    versionId,
    versionNumber: 1,
    trackCount: 2,
    contentHash: "a".repeat(64),
    publishedAt: "2026-07-14T12:00:00.000Z",
    updatedAt: "2026-07-14T12:00:00.000Z",
  };
}

function version(): EventSetVersion {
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
    trackCount: 2,
    contentHash: "a".repeat(64),
    publishedAt: "2026-07-14T12:00:00.000Z",
    tracks: ["a", "b"].map((suffix, position) => ({
      id: `${position + 3}3333333-3333-4333-8333-333333333333`,
      position,
      canonicalKey: `track:${suffix}`,
      recordingMbid: null,
      isrcs: [],
      trackName: `Track ${suffix.toUpperCase()}`,
      artistName: "DJ Test",
      albumName: null,
      originalYear: null,
      durationMs: 180_000,
      providerRefs: {
        spotify: { id: `spotify-${suffix}`, uri: `spotify:track:${suffix}` },
      },
      metadataProvenance: ["musicbrainz"],
    })),
  };
}

function liveStatus(): SpotifyLiveStatus {
  const track = (suffix: string, title: string) => ({
    id: `spotify-${suffix}`,
    uri: `spotify:track:${suffix}`,
    title,
    artists: [{ id: null, name: "DJ Test" }],
    album: null,
    durationMs: 180_000,
  });
  return {
    current: track("a", "Track A"),
    next: track("b", "Track B"),
    progressMs: 30_000,
    isPlaying: true,
    sourceTimestamp: "2026-07-14T12:00:00.000Z",
    device: { id: "device", name: "Mac" },
    shuffle: false,
  };
}

function preparationJob(): EventSetPreparationJob {
  return {
    id: "eventprep-1",
    eventSetId: setId,
    versionId,
    status: "ready",
    revision: 4,
    config: {
      targetPerTrack: 2,
      poolTarget: 24,
      includeDiscovery: true,
      includeAi: false,
      aiBudgetUsd: 0,
      aiCostConfirmed: false,
      discoveryProviders: ["pexels"],
      discoveryMinQualityScore: 0.6,
    },
    errorCode: null,
    cancelRequested: false,
    readyTracks: 1,
    totalTracks: 1,
    poolReady: 24,
    poolAttempts: 1,
    poolRunId: null,
    poolErrorCode: null,
    offlineReady: true,
    createdAt: "2026-07-14T12:00:00.000Z",
    updatedAt: "2026-07-14T12:01:00.000Z",
    completedAt: "2026-07-14T12:01:00.000Z",
    tasks: [
      {
        id: "task-1",
        eventSetTrackId: "33333333-3333-4333-8333-333333333333",
        canonicalTrackId: "track:a",
        position: 0,
        title: "Track A",
        artist: "DJ Test",
        metadataProvenance: ["musicbrainz"],
        vjBrief: "Bright movement",
        status: "ready",
        linkedVisualCount: 2,
        targetVisualCount: 2,
        sourceKinds: ["pexels"],
        errorCode: null,
        attempts: 1,
        discoveryRunId: "curator-1",
        aiRunId: null,
      },
    ],
  };
}
