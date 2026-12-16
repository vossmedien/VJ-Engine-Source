import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import type { WorkerRunResult, WorkerRunner } from "./workerRunner";
import { workerFailureMessage } from "./workerFailure";

const blockingTags = new Set([
  "needs-review",
  "off-theme",
  "slideshow-montage",
  "static",
  "stock-footage",
  "test-pattern",
  "text-heavy-risk",
  "too-dark",
  "visualizer-strobe",
  "watermark-risk",
]);

export async function auditAiVideoAssetQuality({
  assetId,
  runtimeRoot,
  signal,
  worker,
}: {
  assetId: string;
  runtimeRoot: string;
  signal: AbortSignal;
  worker: WorkerRunner;
}): Promise<void> {
  if (readAssetQuality(runtimeRoot, assetId) === null) {
    return;
  }

  throwIfAborted(signal);
  const handle = worker.runCancellable([
    "curator",
    "audit-quality",
    "--data-dir",
    runtimeRoot,
    "--apply",
  ]);
  const cancelAudit = () => handle.cancel();
  signal.addEventListener("abort", cancelAudit, { once: true });

  try {
    parseWorkerResult(await handle.promise);
    throwIfAborted(signal);
  } finally {
    signal.removeEventListener("abort", cancelAudit);
  }

  const quality = readAssetQuality(runtimeRoot, assetId);

  if (quality?.status === "ready" && quality.blockingTag) {
    rejectAsset(runtimeRoot, assetId, quality.blockingTag);
    throw new Error("AI video did not pass the quality gate.");
  }

  if (quality && quality.status !== "ready") {
    throw new Error("AI video did not pass the quality gate.");
  }
}

function readAssetQuality(
  runtimeRoot: string,
  assetId: string,
): { blockingTag: string | null; status: string } | null {
  const databasePath = path.join(runtimeRoot, "library.sqlite3");

  if (!/^[a-zA-Z0-9_-]{3,96}$/.test(assetId) || !fs.existsSync(databasePath)) {
    return null;
  }

  const database = new DatabaseSync(databasePath, { readOnly: true });

  try {
    if (!tableHasColumn(database, "assets", "status")) {
      return null;
    }

    const row = database
      .prepare("SELECT status FROM assets WHERE id = ? LIMIT 1")
      .get(assetId) as { status?: unknown } | undefined;

    if (typeof row?.status !== "string") {
      return null;
    }

    return {
      blockingTag: readBlockingTag(database, assetId),
      status: row.status,
    };
  } finally {
    database.close();
  }
}

function readBlockingTag(
  database: DatabaseSync,
  assetId: string,
): string | null {
  if (!tableExists(database, "asset_tags") || !tableExists(database, "tags")) {
    return null;
  }

  const rows = database
    .prepare(
      `
      SELECT tags.label
      FROM tags
      JOIN asset_tags ON asset_tags.tag_id = tags.id
      WHERE asset_tags.asset_id = ?
      `,
    )
    .all(assetId) as Array<{ label?: unknown }>;

  return (
    rows
      .map((row) => String(row.label ?? "").toLowerCase())
      .find((label) => blockingTags.has(label)) ?? null
  );
}

function rejectAsset(
  runtimeRoot: string,
  assetId: string,
  blockingTag: string,
): void {
  const database = new DatabaseSync(path.join(runtimeRoot, "library.sqlite3"));

  try {
    database
      .prepare(
        `
        UPDATE assets
        SET status = 'rejected',
            error_message = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        `,
      )
      .run(
        `Rejected by AI quality gate: blocking tag: ${blockingTag}`,
        assetId,
      );
  } finally {
    database.close();
  }
}

function tableHasColumn(
  database: DatabaseSync,
  tableName: string,
  columnName: string,
): boolean {
  return (
    tableExists(database, tableName) &&
    (
      database.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{
        name?: unknown;
      }>
    ).some((column) => column.name === columnName)
  );
}

function tableExists(database: DatabaseSync, tableName: string): boolean {
  const row = database
    .prepare(
      `
      SELECT name
      FROM sqlite_master
      WHERE type = 'table' AND name = ?
      LIMIT 1
      `,
    )
    .get(tableName);

  return Boolean(row);
}

function parseWorkerResult(result: WorkerRunResult): void {
  if (result.code !== 0) {
    throw new Error(workerFailureMessage(result));
  }

  JSON.parse(result.stdout || "{}");
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error("AI video job cancelled.");
  }
}
