import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import { afterEach, describe, expect, it } from "vitest";
import { reconcileStaleCuratorRuns } from "./curatorRunReconciliation";

let tempRoots: string[] = [];

describe("reconcileStaleCuratorRuns", () => {
  afterEach(() => {
    for (const root of tempRoots) {
      fs.rmSync(root, { force: true, recursive: true });
    }
    tempRoots = [];
  });

  it("closes orphaned running curator rows left by old worker processes", () => {
    const root = createRuntimeRoot();
    seedCuratorRuns(root);
    const result = reconcileStaleCuratorRuns(
      root,
      new Date("2026-07-06T16:00:00.000Z"),
    );

    expect(result).toEqual({
      reconciledCount: 1,
      reconciledIds: ["curator_old"],
    });
    expect(curatorRun(root, "curator_old")).toMatchObject({
      status: "cancelled",
    });
    expect(curatorRun(root, "curator_fresh")).toMatchObject({
      status: "running",
    });
    expect(curatorRun(root, "curator_completed")).toMatchObject({
      status: "completed",
    });
    expect(
      JSON.parse(curatorRun(root, "curator_old")?.summaryJson ?? "{}"),
    ).toMatchObject({
      provider_errors: { curator: "stale_runtime_reconciled" },
      runtime_reconciled_at: "2026-07-06T16:00:00.000Z",
      status: "cancelled",
    });
  });

  it("is a no-op when the database or curator table does not exist", () => {
    const root = createRuntimeRoot();

    expect(reconcileStaleCuratorRuns(root)).toEqual({
      reconciledCount: 0,
      reconciledIds: [],
    });
  });
});

function createRuntimeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-curator-runs-"));
  tempRoots.push(root);
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function seedCuratorRuns(root: string): void {
  const database = new DatabaseSync(path.join(root, "library.sqlite3"));
  database.exec(`
    CREATE TABLE curator_runs (
      id TEXT PRIMARY KEY,
      style TEXT NOT NULL,
      status TEXT NOT NULL,
      summary_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );
  `);
  const insert = database.prepare(`
    INSERT INTO curator_runs (
      id, style, status, summary_json, created_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  insert.run(
    "curator_old",
    "techno",
    "running",
    JSON.stringify({ provider_errors: {}, status: "running" }),
    "2026-07-06 15:40:00",
    null,
  );
  insert.run(
    "curator_fresh",
    "techno",
    "running",
    JSON.stringify({ provider_errors: {}, status: "running" }),
    "2026-07-06 15:50:00",
    null,
  );
  insert.run(
    "curator_completed",
    "techno",
    "completed",
    JSON.stringify({ provider_errors: {}, status: "completed" }),
    "2026-07-06 15:35:00",
    "2026-07-06 15:36:00",
  );
  database.close();
}

function curatorRun(
  root: string,
  id: string,
): { status: string; summaryJson: string } | null {
  const database = new DatabaseSync(path.join(root, "library.sqlite3"), {
    readOnly: true,
  });
  const row = database
    .prepare(
      `
    SELECT status, summary_json AS summaryJson
    FROM curator_runs
    WHERE id = ?
  `,
    )
    .get(id) as { status?: string; summaryJson?: string } | undefined;

  database.close();
  return row?.status && row.summaryJson
    ? { status: row.status, summaryJson: row.summaryJson }
    : null;
}
