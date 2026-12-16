import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";

export type WorkerJobReconciliationResult = {
  reconciledCount: number;
  reconciledIds: string[];
};

const staleCutoffMinutes = 15;
const staleRuntimeError = "stale_runtime_reconciled";

export function reconcileStaleWorkerJobs(
  runtimeRoot: string,
  now = new Date(),
): WorkerJobReconciliationResult {
  const databasePath = path.join(runtimeRoot, "library.sqlite3");

  if (!fs.existsSync(databasePath)) {
    return emptyResult();
  }

  const database = new DatabaseSync(databasePath);
  try {
    database.exec("PRAGMA busy_timeout = 2500");

    if (!tableExists(database, "jobs")) {
      return emptyResult();
    }

    const rows = database
      .prepare(
        `
      SELECT id
      FROM jobs
      WHERE status = 'running'
        AND updated_at < ?
      ORDER BY updated_at ASC
    `,
      )
      .all(
        sqliteTimestamp(new Date(now.getTime() - staleCutoffMinutes * 60_000)),
      ) as Array<{ id: string }>;

    if (!rows.length) {
      return emptyResult();
    }

    const statement = database.prepare(`
      UPDATE jobs
      SET status = 'error',
          error_message = ?,
          updated_at = CURRENT_TIMESTAMP,
          completed_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'running'
    `);

    for (const row of rows) {
      statement.run(staleRuntimeError, row.id);
    }

    return {
      reconciledCount: rows.length,
      reconciledIds: rows.map((row) => row.id),
    };
  } finally {
    database.close();
  }
}

function emptyResult(): WorkerJobReconciliationResult {
  return { reconciledCount: 0, reconciledIds: [] };
}

function sqliteTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function tableExists(database: DatabaseSync, tableName: string): boolean {
  const row = database
    .prepare(
      `
    SELECT 1 AS exists_flag
    FROM sqlite_master
    WHERE type = 'table' AND name = ?
    LIMIT 1
  `,
    )
    .get(tableName) as { exists_flag?: unknown } | undefined;

  return Boolean(row?.exists_flag);
}
