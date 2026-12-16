import {
  fillPreparationPool,
  preparationLinkStats,
} from "./eventSetPreparationAssets";
import { parsePreparationConfig } from "./eventSetPreparationModels";
import type { DatabaseSync } from "./sqliteDatabase";

export const MAX_PREPARATION_ATTEMPTS = 3;

export function recoverPreparationTasks(database: DatabaseSync): string[] {
  const rows = database
    .prepare(
      `
      SELECT id FROM event_set_preparation_jobs
      WHERE status = 'running' AND cancel_requested = 0
    `,
    )
    .all() as Array<{ id: string }>;
  database
    .prepare(
      `
      UPDATE event_set_preparation_tasks SET status = 'queued',
        discovery_run_id = NULL, ai_run_id = NULL,
        error_code = 'APP_RESTART_RECOVERY', updated_at = CURRENT_TIMESTAMP
      WHERE status = 'running' AND job_id IN (
        SELECT id FROM event_set_preparation_jobs WHERE status = 'running'
      )
    `,
    )
    .run();
  database
    .prepare(
      `
      UPDATE event_set_preparation_tasks SET status = 'queued',
        discovery_run_id = NULL, ai_run_id = NULL,
        updated_at = CURRENT_TIMESTAMP
      WHERE status IN ('partial', 'error') AND attempts < ?
        AND linked_visual_count < target_visual_count AND job_id IN (
          SELECT id FROM event_set_preparation_jobs WHERE status = 'running'
        )
    `,
    )
    .run(MAX_PREPARATION_ATTEMPTS);
  database
    .prepare(
      `
      UPDATE event_set_preparation_jobs SET pool_run_id = NULL,
        pool_error_code = 'APP_RESTART_RECOVERY',
        revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE status = 'running' AND pool_run_id IS NOT NULL
    `,
    )
    .run();
  return rows.map(({ id }) => id);
}

export function finishPreparationTask(
  database: DatabaseSync,
  taskId: string,
): void {
  const row = database
    .prepare(
      `
      SELECT tasks.job_id, tracks.canonical_track_id,
        tasks.target_visual_count, tasks.attempts,
        jobs.version_id, jobs.config_json
      FROM event_set_preparation_tasks AS tasks
      JOIN event_set_tracks_local AS tracks
        ON tracks.id = tasks.event_set_track_id
      JOIN event_set_preparation_jobs AS jobs ON jobs.id = tasks.job_id
      WHERE tasks.id = ?
    `,
    )
    .get(taskId) as Record<string, unknown> | undefined;
  if (!row) throw new Error("event_set_preparation_task_not_found");
  const linked = preparationLinkStats(database, String(row.canonical_track_id));
  const status = taskStatus(
    linked.count,
    Number(row.target_visual_count),
    Number(row.attempts),
  );
  database
    .prepare(
      `
      UPDATE event_set_preparation_tasks SET status = ?,
        linked_visual_count = ?, source_kinds_json = ?,
        discovery_run_id = CASE WHEN ? = 'queued' THEN NULL ELSE discovery_run_id END,
        ai_run_id = CASE WHEN ? = 'queued' THEN NULL ELSE ai_run_id END,
        updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `,
    )
    .run(
      status,
      linked.count,
      JSON.stringify(linked.sources),
      status,
      status,
      taskId,
    );
  const config = parsePreparationConfig(String(row.config_json));
  fillPreparationPool(database, String(row.version_id), config.poolTarget);
  database
    .prepare(
      `
      UPDATE event_set_preparation_jobs SET revision = revision + 1,
        updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `,
    )
    .run(String(row.job_id));
}

function taskStatus(
  linked: number,
  target: number,
  attempts: number,
): "queued" | "ready" | "partial" | "error" {
  if (linked >= target) return "ready";
  if (attempts < MAX_PREPARATION_ATTEMPTS) return "queued";
  return linked > 0 ? "partial" : "error";
}
