import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { CuratorClient } from "./curatorClient";
import { CuratorDeviceSessionStore } from "./curatorDeviceSession";
import { EventSetDatabase } from "./eventSetDatabase";
import {
  canonicalTrackId,
  DeterministicDiscovery,
  EVENT_SET_ID,
  EVENT_SET_VERSION_ID,
  EventSetContractServer,
  failedAiRun,
  POOL_COUNT,
  prepareDecodableAssets,
  ReversibleSecureStorage,
  TRACK_COUNT,
  verifyAssetsDecodable,
} from "./eventSetEndToEndFixture";
import { EventSetPreparationQueue } from "./eventSetPreparationQueue";
import { EventSetPreparationStore } from "./eventSetPreparationStore";
import { EventSetRuntime } from "./eventSetRuntime";
import { EventSetVisualAssets } from "./eventSetVisualAssets";
import { MainEventSetPlayback } from "./mainEventSetPlayback";

describe("Event Set deterministic end-to-end", () => {
  it("prepares 100 tracks, reports readiness, recovers, and plays offline", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "event-set-e2e-"));
    const server = new EventSetContractServer();
    const runtimes: EventSetRuntime[] = [];
    let serverRunning = false;
    try {
      const { databasePath, assetPaths } = prepareDecodableAssets(root);
      const serverUrl = await server.start();
      serverRunning = true;
      const discovery = new DeterministicDiscovery(databasePath);
      const first = createRuntime(root, serverUrl, discovery);
      runtimes.push(first.runtime);

      const connectUrl = new URL(first.runtime.connectionUrl("de"));
      const state = connectUrl.searchParams.get("state");
      expect(state).toBeTruthy();
      await first.runtime.completeConnection(
        `vjengine://playlist-curator?code=fixture-code&state=${state}`,
      );
      expect(server.exchangeRequests[0]).toMatchObject({
        code: "fixture-code",
        state,
      });
      expect(
        first.database.loadVersion(EVENT_SET_VERSION_ID)?.tracks,
      ).toHaveLength(TRACK_COUNT);
      expect(first.database.versionEtag(EVENT_SET_VERSION_ID)).toBe(
        '"event-set-e2e-v1"',
      );

      first.runtime.activate({
        eventSetId: EVENT_SET_ID,
        versionId: EVENT_SET_VERSION_ID,
        mode: "manual",
      });
      discovery.pauseAfter(10);
      const started = first.runtime.prepare({
        targetPerTrack: 2,
        poolTarget: POOL_COUNT,
        includeDiscovery: true,
        includeAi: false,
        aiBudgetUsd: 0,
        aiCostConfirmed: false,
      });
      await waitFor(() => pausedAt(first.store, started.id, 10));

      first.runtime.stop();
      const interrupted = first.store.get(started.id);
      expect(interrupted?.tasks.some((task) => task.status === "running")).toBe(
        true,
      );
      expect(first.store.recoverInterrupted()).toContain(started.id);
      expect(first.store.get(started.id)?.tasks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            status: "queued",
            errorCode: "APP_RESTART_RECOVERY",
          }),
        ]),
      );

      discovery.pauseAfter(35);
      const second = createRuntime(root, serverUrl, discovery);
      runtimes.push(second.runtime);
      await waitFor(() => pausedAt(second.store, started.id, 35));
      const cancelled = second.runtime.cancelPreparation(started.id);
      expect(cancelled).toMatchObject({
        status: "cancelled",
        offlineReady: false,
      });
      expect(discovery.cancelledRuns.length).toBeGreaterThan(0);

      discovery.pauseAfter(null);
      expect(second.runtime.resumePreparation(started.id)).toMatchObject({
        status: "running",
        cancelRequested: false,
      });
      await waitFor(
        () => second.store.get(started.id)?.status === "ready",
        300_000,
      );
      await second.runtime.flushPreparationSync();

      const completed = second.store.get(started.id);
      expect(completed).toMatchObject({
        status: "ready",
        readyTracks: TRACK_COUNT,
        totalTracks: TRACK_COUNT,
        poolReady: POOL_COUNT,
        offlineReady: true,
      });
      expect(
        completed?.tasks.every(
          (task) => task.status === "ready" && task.linkedVisualCount >= 2,
        ),
      ).toBe(true);
      verifyAssetsDecodable(assetPaths);

      const finalAggregate = server.preparationUpdates.at(-1);
      const finalTrackUpdate = server.trackUpdates.at(-1);
      expect(finalAggregate).toMatchObject({
        status: "ready",
        readyTracks: TRACK_COUNT,
        poolReady: POOL_COUNT,
        offlineReady: true,
      });
      const reportedTracks = arrayValue(finalTrackUpdate?.tracks);
      expect(reportedTracks).toHaveLength(TRACK_COUNT);
      expect(
        new Set(reportedTracks.map((track) => stringValue(track, "trackId")))
          .size,
      ).toBe(TRACK_COUNT);
      expect(
        server.idempotencyKeys.every((key) => key.startsWith("vjprep_")),
      ).toBe(true);

      const visualAssets = new EventSetVisualAssets(root);
      expect(
        visualAssets.forPool(EVENT_SET_VERSION_ID, POOL_COUNT),
      ).toHaveLength(POOL_COUNT);
      expect(visualAssets.forTrack(canonicalTrackId(0))).toHaveLength(2);

      server.setLivePosition(49);
      second.runtime.setMode("spotify-live");
      const liveStartedAt = performance.now();
      second.runtime.start();
      await waitFor(
        () => second.runtime.status().current?.position === 49,
        5_000,
      );
      const currentNextLatencyMs = performance.now() - liveStartedAt;
      const liveStatus = second.runtime.status();
      expect(currentNextLatencyMs).toBeLessThan(5_000);
      expect(liveStatus.current).toMatchObject({
        position: 49,
        matchQuality: "exact",
        source: "spotify-live",
      });
      expect(liveStatus.next).toMatchObject({
        position: 50,
        source: "spotify-live",
      });

      const livePlayback = playbackProbe(visualAssets);
      livePlayback.playback.apply(liveStatus);
      expect(livePlayback.queues.at(-1)).toMatchObject({
        currentCount: 2,
        nextCount: 2,
      });
      server.setUnknownLive();
      await second.runtime.pollNow();
      const fallbackStatus = second.runtime.status();
      expect(fallbackStatus.current).toMatchObject({
        matchQuality: "fallback",
        source: "shared-pool",
      });
      livePlayback.playback.apply(fallbackStatus);
      expect(livePlayback.queues.at(-1)?.currentCount).toBe(POOL_COUNT);

      second.runtime.stop();
      await server.stop();
      serverRunning = false;
      const offline = createRuntime(root, serverUrl, discovery);
      runtimes.push(offline.runtime);
      expect(offline.client.status()).toMatchObject({ connected: true });
      offline.runtime.activate({
        eventSetId: EVENT_SET_ID,
        versionId: EVENT_SET_VERSION_ID,
        mode: "manual",
      });
      const offlinePlayback = playbackProbe(new EventSetVisualAssets(root));
      for (let position = 0; position < TRACK_COUNT; position += 1) {
        const status = offline.runtime.status();
        expect(status.current?.position).toBe(position);
        expect(status.current?.source).toBe("event-set");
        expect(status.next?.position ?? null).toBe(
          position + 1 < TRACK_COUNT ? position + 1 : null,
        );
        offlinePlayback.playback.apply(status);
        expect(offlinePlayback.queues.at(-1)?.currentCount).toBe(2);
        if (position + 1 < TRACK_COUNT) offline.runtime.manualStep(1);
      }
      expect(offline.store.get(started.id)?.offlineReady).toBe(true);
      expect(
        fs.readFileSync(path.join(root, "curator-device.json"), "utf8"),
      ).not.toContain("refresh-");

      writeReport({
        status: "passed",
        trackCount: TRACK_COUNT,
        readyTracks: completed?.readyTracks,
        visualsPerTrack: 2,
        poolAssets: completed?.poolReady,
        decoderPreflights: assetPaths.length,
        crashRecovery: true,
        cancelResume: true,
        offlineTrackTransitions: TRACK_COUNT,
        statusUpdates: server.preparationUpdates.length,
        trackStatusBatches: server.trackUpdates.length,
        currentNextLatencyMs: Math.round(currentNextLatencyMs),
        aiRuns: 0,
        completedAt: new Date().toISOString(),
      });
    } finally {
      for (const runtime of runtimes) runtime.stop();
      if (serverRunning) await server.stop();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 600_000);
});

function createRuntime(
  root: string,
  serverUrl: string,
  discovery: DeterministicDiscovery,
) {
  const database = new EventSetDatabase(root);
  const store = new EventSetPreparationStore(database.databaseFile());
  const sessions = new CuratorDeviceSessionStore(
    root,
    new ReversibleSecureStorage(),
    serverUrl,
  );
  const client = new CuratorClient(sessions);
  let runtime: EventSetRuntime | null = null;
  const queue = new EventSetPreparationQueue({
    store,
    startDiscovery: discovery.start,
    getDiscovery: discovery.get,
    cancelDiscovery: discovery.cancel,
    startAi: failedAiRun,
    getAi: failedAiRun,
    cancelAi: failedAiRun,
    onUpdate: (job) => runtime?.preparationUpdated(job),
    pollIntervalMs: 2,
  });
  runtime = new EventSetRuntime({
    client,
    database,
    preparationQueue: queue,
    appVersion: "event-set-e2e",
    activePollMs: 60_000,
    idlePollMs: 60_000,
  });
  return { client, database, runtime, store };
}

function playbackProbe(assets: EventSetVisualAssets) {
  const queues: Array<{ currentCount: number; nextCount: number }> = [];
  const playback = new MainEventSetPlayback({
    assets,
    queueAssets: (current, next) => {
      queues.push({ currentCount: current.length, nextCount: next.length });
      return true;
    },
  });
  return { playback, queues };
}

function pausedAt(
  store: EventSetPreparationStore,
  jobId: string,
  readyTracks: number,
): boolean {
  const job = store.get(jobId);
  return (
    job?.readyTracks === readyTracks &&
    job.tasks.some((task) => task.status === "running")
  );
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 180_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("event_set_e2e_wait_timeout");
}

function arrayValue(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("event_set_e2e_array_expected");
  return value;
}

function stringValue(value: unknown, key: string): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("event_set_e2e_object_expected");
  }
  const property = Reflect.get(value, key);
  if (typeof property !== "string")
    throw new Error("event_set_e2e_string_expected");
  return property;
}

function writeReport(report: Record<string, unknown>): void {
  const reportPath = process.env.EVENT_SET_E2E_REPORT;
  if (!reportPath) return;
  const absolutePath = path.resolve(reportPath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, `${JSON.stringify(report, null, 2)}\n`);
}
