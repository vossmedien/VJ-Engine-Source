import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";

type ReconciledCuratorRunRow = {
  id: string;
  summary_json: string;
};

export type CuratorRunReconciliationResult = {
  reconciledCount: number;
  reconciledIds: string[];
};

const staleCutoffMinutes = 15;

export function reconcileStaleCuratorRuns(
  runtimeRoot: string,
  now = new Date(),
): CuratorRunReconciliationResult {
  const databasePath = path.join(runtimeRoot, "library.sqlite3");

  if (!fs.existsSync(databasePath)) {
    return { reconciledCount: 0, reconciledIds: [] };
  }

  const database = new DatabaseSync(databasePath);
  try {
    database.exec("PRAGMA busy_timeout = 2500");

    if (!tableExists(database, "curator_runs")) {
      return { reconciledCount: 0, reconciledIds: [] };
    }

    const cutoff = sqliteTimestamp(
      new Date(now.getTime() - staleCutoffMinutes * 60_000),
    );
    const rows = database
      .prepare(
        `
      SELECT id, summary_json
      FROM curator_runs
      WHERE status = 'running'
        AND completed_at IS NULL
        AND created_at < ?
      ORDER BY created_at ASC
    `,
      )
      .all(cutoff) as ReconciledCuratorRunRow[];

    if (!rows.length) {
      return { reconciledCount: 0, reconciledIds: [] };
    }

    const statement = database.prepare(`
      UPDATE curator_runs
      SET status = 'cancelled',
          summary_json = ?,
          completed_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'running'
    `);

    for (const row of rows) {
      statement.run(reconciledSummaryJson(row.summary_json, now), row.id);
    }

    return {
      reconciledCount: rows.length,
      reconciledIds: rows.map((row) => row.id),
    };
  } finally {
    database.close();
  }
}

function reconciledSummaryJson(summaryJson: string, now: Date): string {
  const summary = parseSummary(summaryJson);
  const providerErrors = isRecord(summary.provider_errors)
    ? summary.provider_errors
    : {};

  return JSON.stringify(
    {
      ...summary,
      status: "cancelled",
      provider_errors: {
        ...providerErrors,
        curator: "stale_runtime_reconciled",
      },
      runtime_reconciled_at: now.toISOString(),
    },
    null,
    2,
  );
}

function parseSummary(summaryJson: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(summaryJson) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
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
