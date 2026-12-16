import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import { afterEach, describe, expect, it } from "vitest";
import { reconcileStaleWorkerJobs } from "./workerJobReconciliation";

let tempRoots: string[] = [];

describe("reconcileStaleWorkerJobs", () => {
  afterEach(() => {
    for (const root of tempRoots) {
      fs.rmSync(root, { force: true, recursive: true });
    }
    tempRoots = [];
  });

  it("marks orphaned running worker jobs as errors", () => {
    const root = createRuntimeRoot();
    seedJobs(root);
    const result = reconcileStaleWorkerJobs(
      root,
      new Date("2026-07-06T16:00:00.000Z"),
    );

    expect(result).toEqual({
      reconciledCount: 1,
      reconciledIds: ["job_old_running"],
    });
    expect(job(root, "job_old_running")).toMatchObject({
      errorMessage: "stale_runtime_reconciled",
      status: "error",
    });
    expect(job(root, "job_fresh_running")).toMatchObject({
      errorMessage: null,
      status: "running",
    });
    expect(job(root, "job_completed")).toMatchObject({
      status: "completed",
    });
  });

  it("is a no-op when the database or jobs table does not exist", () => {
    const root = createRuntimeRoot();

    expect(reconcileStaleWorkerJobs(root)).toEqual({
      reconciledCount: 0,
      reconciledIds: [],
    });
  });
});

function createRuntimeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-worker-reconcile-"));
  tempRoots.push(root);
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function seedJobs(root: string): void {
  const database = new DatabaseSync(path.join(root, "library.sqlite3"));
  database.exec(`
    CREATE TABLE jobs (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      asset_id TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );
  `);
  const insert = database.prepare(`
    INSERT INTO jobs (
      id, type, status, asset_id, payload_json,
      error_message, created_at, updated_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insert.run(
    "job_old_running",
    "ingest",
    "running",
    "asset_a",
    "{}",
    null,
    "2026-07-06 15:00:00",
    "2026-07-06 15:40:00",
    null,
  );
  insert.run(
    "job_fresh_running",
    "analysis",
    "running",
    "asset_b",
    "{}",
    null,
    "2026-07-06 15:58:00",
    "2026-07-06 15:58:00",
    null,
  );
  insert.run(
    "job_completed",
    "ingest",
    "completed",
    "asset_c",
    "{}",
    null,
    "2026-07-06 15:20:00",
    "2026-07-06 15:21:00",
    "2026-07-06 15:21:00",
  );
  database.close();
}

function job(
  root: string,
  id: string,
): { completedAt: string | null; errorMessage: string | null; status: string } {
  const database = new DatabaseSync(path.join(root, "library.sqlite3"), {
    readOnly: true,
  });
  const row = database
    .prepare(
      `
    SELECT status, error_message AS errorMessage, completed_at AS completedAt
    FROM jobs
    WHERE id = ?
  `,
    )
    .get(id) as {
    completedAt: string | null;
    errorMessage: string | null;
    status: string;
  };

  database.close();
  return row;
}
