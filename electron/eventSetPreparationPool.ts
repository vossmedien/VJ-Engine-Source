import {
  fillPreparationPool,
  preparationCounts,
} from "./eventSetPreparationAssets";
import { parsePreparationConfig } from "./eventSetPreparationModels";
import type { DatabaseSync } from "./sqliteDatabase";

export const MAX_POOL_PREPARATION_ATTEMPTS = 12;

export function claimPreparationPool(
  database: DatabaseSync,
  jobId: string,
): number | null {
  const row = database
    .prepare(
      `
      SELECT version_id, config_json, pool_attempts, pool_run_id
      FROM event_set_preparation_jobs
      WHERE id = ? AND status = 'running' AND cancel_requested = 0
    `,
    )
    .get(jobId) as Record<string, unknown> | undefined;
  if (!row || row.pool_run_id) return null;
  const config = parsePreparationConfig(String(row.config_json));
  if (!config.includeDiscovery) return null;
  fillPreparationPool(database, String(row.version_id), config.poolTarget);
  const counts = preparationCounts(database, jobId, String(row.version_id));
  const attempts = Number(row.pool_attempts);
  if (
    counts.poolReady >= config.poolTarget ||
    attempts >= MAX_POOL_PREPARATION_ATTEMPTS
  ) {
    return null;
  }
  const nextAttempt = attempts + 1;
  database
    .prepare(
      `
      UPDATE event_set_preparation_jobs SET pool_attempts = ?,
        pool_error_code = NULL, revision = revision + 1,
        updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `,
    )
    .run(nextAttempt, jobId);
  return nextAttempt;
}

export function attachPreparationPoolRun(
  database: DatabaseSync,
  jobId: string,
  runId: string,
): void {
  database
    .prepare(
      `
      UPDATE event_set_preparation_jobs SET pool_run_id = ?,
        updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'
    `,
    )
    .run(runId, jobId);
}

export function finishPreparationPoolAttempt(
  database: DatabaseSync,
  jobId: string,
  errorCode: string | null,
): void {
  const row = database
    .prepare(
      "SELECT version_id, config_json FROM event_set_preparation_jobs WHERE id = ?",
    )
    .get(jobId) as { version_id: string; config_json: string } | undefined;
  if (!row) throw new Error("event_set_preparation_job_not_found");
  const config = parsePreparationConfig(row.config_json);
  fillPreparationPool(database, row.version_id, config.poolTarget);
  database
    .prepare(
      `
      UPDATE event_set_preparation_jobs SET pool_run_id = NULL,
        pool_error_code = ?, revision = revision + 1,
        updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `,
    )
    .run(errorCode, jobId);
}
