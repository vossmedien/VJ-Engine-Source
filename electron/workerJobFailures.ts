import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";

export type WorkerJobFailure = {
  assetId: string | null;
  completedAt: string | null;
  createdAt: string;
  errorMessage: string;
  id: string;
  type: string;
  updatedAt: string;
};

export type WorkerJobFailureAckResult = {
  acknowledgedCount: number;
  failures: WorkerJobFailure[];
  remainingCount: number;
};

type SqlWorkerJobFailureRow = {
  asset_id: string | null;
  completed_at: string | null;
  created_at: string;
  error_message: string | null;
  id: string;
  type: string;
  updated_at: string;
};

const maxFailureRows = 10;
const safeJobIdPattern = /^job_[a-zA-Z0-9_-]{8,96}$/;

export function listWorkerJobFailures(runtimeRoot: string): WorkerJobFailure[] {
  const databasePath = libraryDatabasePath(runtimeRoot);

  if (!fs.existsSync(databasePath)) {
    return [];
  }

  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    database.exec("PRAGMA busy_timeout = 2500");
    const rows = database
      .prepare(
        [
          "SELECT id, type, asset_id, error_message,",
          "created_at, updated_at, completed_at",
          "FROM jobs",
          "WHERE status = 'error'",
          "ORDER BY updated_at DESC",
          "LIMIT ?",
        ].join(" "),
      )
      .all(maxFailureRows) as SqlWorkerJobFailureRow[];

    return rows.map(workerJobFailureFromRow);
  } finally {
    database.close();
  }
}

export function acknowledgeWorkerJobFailures(
  runtimeRoot: string,
  requestedIds?: string[],
): WorkerJobFailureAckResult {
  const databasePath = libraryDatabasePath(runtimeRoot);

  if (!fs.existsSync(databasePath)) {
    return {
      acknowledgedCount: 0,
      failures: [],
      remainingCount: 0,
    };
  }

  const ids = normalizeJobIds(requestedIds);
  const database = new DatabaseSync(databasePath);

  try {
    database.exec("PRAGMA busy_timeout = 2500");
    const beforeCount = countErrorJobs(database);

    if (ids.length > 0) {
      const placeholders = ids.map(() => "?").join(", ");
      database
        .prepare(
          [
            "UPDATE jobs",
            "SET status = 'acknowledged_error', updated_at = CURRENT_TIMESTAMP",
            "WHERE status = 'error'",
            `AND id IN (${placeholders})`,
          ].join(" "),
        )
        .run(...ids);
    } else {
      database
        .prepare(
          [
            "UPDATE jobs",
            "SET status = 'acknowledged_error', updated_at = CURRENT_TIMESTAMP",
            "WHERE status = 'error'",
          ].join(" "),
        )
        .run();
    }

    const remainingCount = countErrorJobs(database);

    return {
      acknowledgedCount: Math.max(0, beforeCount - remainingCount),
      failures: listWorkerJobFailures(runtimeRoot),
      remainingCount,
    };
  } finally {
    database.close();
  }
}

function workerJobFailureFromRow(
  row: SqlWorkerJobFailureRow,
): WorkerJobFailure {
  return {
    assetId: row.asset_id,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    errorMessage: safeErrorMessage(row.error_message),
    id: row.id,
    type: row.type,
    updatedAt: row.updated_at,
  };
}

function countErrorJobs(database: DatabaseSync): number {
  const row = database
    .prepare("SELECT COUNT(*) AS count FROM jobs WHERE status = 'error'")
    .get() as { count?: unknown } | undefined;
  const count = Number(row?.count ?? 0);

  return Number.isFinite(count) ? count : 0;
}

function normalizeJobIds(ids: string[] | undefined): string[] {
  return Array.from(
    new Set((ids ?? []).filter((id) => safeJobIdPattern.test(id))),
  );
}

function libraryDatabasePath(runtimeRoot: string): string {
  return path.join(runtimeRoot, "library.sqlite3");
}

function safeErrorMessage(message: string | null): string {
  return (message || "Worker job failed.").replace(
    /(^|\s)\/(?:[^\s/]+\/)+([^\s/]+)/g,
    "$1$2",
  );
}
