// @vitest-environment node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import { afterEach, describe, expect, it } from "vitest";
import {
  inspectPartyHardening,
  scanDirectoryIncrementally,
  type LogRotationResult,
} from "./hardening";
import { createInitialPlayerState } from "./playerState";
import type { RemoteServerStatus } from "./remoteServer";

let tempRoots: string[] = [];

describe("inspectPartyHardening", () => {
  afterEach(() => {
    for (const root of tempRoots) {
      fs.rmSync(root, { force: true, recursive: true });
    }
    tempRoots = [];
  });

  it("counts stale curator rows in worker health", () => {
    const paths = createRuntimePaths();
    seedStaleCuratorRun(paths.root);
    const state = {
      ...createInitialPlayerState([
        {
          durationSeconds: 60,
          id: "clip-ready",
          source: "provider",
          src: "/clip.mp4",
          title: "Ready Clip",
        },
      ]),
      outputOpen: true,
    };
    const result = inspectPartyHardening(
      paths,
      state,
      remoteStatus(),
      logRotation(),
    );

    expect(result.health.worker).toBe("error");
    expect(result.health.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "worker-stale-jobs",
          message: "1 worker job(s) appear stale.",
        }),
      ]),
    );
    expect(
      result.watchdogs.find((watchdog) => watchdog.id === "worker-jobs"),
    ).toMatchObject({
      message: "1 running, 1 stale, 0 error.",
      status: "error",
    });
  });

  it("scans nested cache files asynchronously with a hard file limit", async () => {
    const paths = createRuntimePaths();
    const nested = path.join(paths.cache, "nested");
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(paths.cache, "a.bin"), "1234");
    fs.writeFileSync(path.join(nested, "b.bin"), "12345");
    fs.writeFileSync(path.join(nested, "c.bin"), "123456");

    await expect(
      scanDirectoryIncrementally(paths.cache, { batchSize: 1 }),
    ).resolves.toMatchObject({ bytes: 15, files: 3, status: "ready" });
    await expect(
      scanDirectoryIncrementally(paths.cache, { maxFiles: 2 }),
    ).resolves.toMatchObject({ files: 2, status: "ready", truncated: true });
  });
});

function createRuntimePaths() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-hardening-"));
  tempRoots.push(root);
  const paths = {
    root,
    cache: path.join(root, "cache"),
    logs: path.join(root, "logs"),
    temp: path.join(root, "temp"),
  };

  for (const directory of Object.values(paths)) {
    fs.mkdirSync(directory, { recursive: true });
  }

  return paths;
}

function seedStaleCuratorRun(root: string): void {
  const database = new DatabaseSync(path.join(root, "library.sqlite3"));
  database.exec(`
    CREATE TABLE jobs (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE curator_runs (
      id TEXT PRIMARY KEY,
      style TEXT NOT NULL,
      status TEXT NOT NULL,
      summary_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );
  `);
  database
    .prepare(
      `
    INSERT INTO curator_runs (
      id, style, status, summary_json, created_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `,
    )
    .run(
      "curator_stale",
      "techno",
      "running",
      "{}",
      "2026-07-06 12:00:00",
      null,
    );
  database.close();
}

function remoteStatus(): RemoteServerStatus {
  return {
    clientBuildId: "test",
    enabled: true,
    host: "127.0.0.1",
    lanUrl: "http://127.0.0.1:5188",
    localUrl: "http://127.0.0.1:5188",
    port: 5188,
    token: "token",
    tokenRequired: true,
    transport: {
      backpressureSkips: 0,
      beatMessagesSent: 0,
      bufferedAmountBytes: 0,
      bytesSent: 0,
      coalescedBroadcasts: 0,
      controlMessagesSent: 0,
      deltaMessagesSent: 0,
      fullSnapshotsSent: 0,
      highWaterMarkBytes: 262_144,
      maxBufferedAmountBytes: 0,
      messagesSent: 0,
      protocolVersion: 1,
      resyncSnapshotsSent: 0,
      revision: 0,
    },
    websocketClients: 0,
  };
}

function logRotation(): LogRotationResult {
  return {
    logBytes: 0,
    message: "ok",
    ok: true,
    rotated: false,
  };
}
