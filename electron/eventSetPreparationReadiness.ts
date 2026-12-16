import { preparationCounts } from "./eventSetPreparationAssets";
import { parsePreparationConfig } from "./eventSetPreparationModels";
import type { PreparationTaskStatus } from "./eventSetDomain";
import type { DatabaseSync } from "./sqliteDatabase";

export function refreshedTaskStatus(
  current: PreparationTaskStatus,
  linkedVisualCount: number,
  targetVisualCount: number,
): PreparationTaskStatus {
  if (linkedVisualCount >= targetVisualCount) return "ready";
  if (current !== "ready") return current;
  return linkedVisualCount > 0 ? "partial" : "error";
}

export function revalidateReadyPreparation(
  database: DatabaseSync,
  jobId: string,
  row: Record<string, unknown>,
): void {
  const config = parsePreparationConfig(String(row.config_json));
  const counts = preparationCounts(database, jobId, String(row.version_id));
  if (
    counts.readyTracks === counts.totalTracks &&
    counts.poolReady >= config.poolTarget
  ) {
    return;
  }
  database
    .prepare(
      `
    UPDATE event_set_preparation_jobs SET status = 'partial',
      error_code = 'LOCAL_ASSET_MISSING', revision = revision + 1,
      updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'ready'
  `,
    )
    .run(jobId);
}
