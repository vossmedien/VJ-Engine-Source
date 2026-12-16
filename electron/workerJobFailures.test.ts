import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import { afterEach, describe, expect, it } from "vitest";
import {
  acknowledgeWorkerJobFailures,
  listWorkerJobFailures,
} from "./workerJobFailures";

let tempRoots: string[] = [];

describe("workerJobFailures", () => {
  afterEach(() => {
    for (const root of tempRoots) {
      fs.rmSync(root, { force: true, recursive: true });
    }
    tempRoots = [];
  });

  it("lists worker failures without leaking payload paths", () => {
    const root = createRuntimeRoot();
    seedJobs(root);

    const failures = listWorkerJobFailures(root);

    expect(failures).toHaveLength(2);
    expect(failures[0]).toMatchObject({
      id: "job_error_new",
      type: "ingest",
      errorMessage: "Media tool failed with exit code 1: ffprobe",
    });
    expect(JSON.stringify(failures)).not.toContain("/private/source.mp4");
    expect(JSON.stringify(failures)).not.toContain("/opt/homebrew");
  });

  it("acknowledges selected failures while keeping old details queryable", () => {
    const root = createRuntimeRoot();
    seedJobs(root);

    const result = acknowledgeWorkerJobFailures(root, ["job_error_new"]);
    const failures = listWorkerJobFailures(root);

    expect(result.acknowledgedCount).toBe(1);
    expect(result.remainingCount).toBe(1);
    expect(failures.map((failure) => failure.id)).toEqual(["job_error_old"]);
    expect(jobStatus(root, "job_error_new")).toBe("acknowledged_error");
  });

  it("acknowledges all open failures when no ids are provided", () => {
    const root = createRuntimeRoot();
    seedJobs(root);

    const result = acknowledgeWorkerJobFailures(root);

    expect(result.acknowledgedCount).toBe(2);
    expect(result.remainingCount).toBe(0);
    expect(listWorkerJobFailures(root)).toEqual([]);
  });
});

function createRuntimeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-worker-jobs-"));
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
  database
    .prepare(
      `
    INSERT INTO jobs (
      id, type, status, asset_id, payload_json,
      error_message, created_at, updated_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
    )
    .run(
      "job_error_old",
      "analysis",
      "error",
      "asset_a",
      "{}",
      "Analysis failed.",
      "2026-07-04 12:00:00",
      "2026-07-04 12:00:00",
      "2026-07-04 12:00:00",
    );
  database
    .prepare(
      `
    INSERT INTO jobs (
      id, type, status, asset_id, payload_json,
      error_message, created_at, updated_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
    )
    .run(
      "job_error_new",
      "ingest",
      "error",
      "asset_b",
      JSON.stringify({ source_path: "/private/source.mp4" }),
      "Media tool failed with exit code 1: /opt/homebrew/bin/ffprobe",
      "2026-07-04 13:00:00",
      "2026-07-04 13:00:00",
      "2026-07-04 13:00:00",
    );
  database
    .prepare(
      `
    INSERT INTO jobs (
      id, type, status, asset_id, payload_json,
      error_message, created_at, updated_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
    )
    .run(
      "job_completed",
      "ingest",
      "completed",
      "asset_c",
      "{}",
      null,
      "2026-07-04 14:00:00",
      "2026-07-04 14:00:00",
      "2026-07-04 14:00:00",
    );
  database.close();
}

function jobStatus(root: string, id: string): string | null {
  const database = new DatabaseSync(path.join(root, "library.sqlite3"), {
    readOnly: true,
  });
  const row = database
    .prepare("SELECT status FROM jobs WHERE id = ?")
    .get(id) as { status?: string } | undefined;
  database.close();
  return row?.status ?? null;
}
