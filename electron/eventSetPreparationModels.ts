import type { EventSetPreparationStatus } from "./eventSetContracts";
import type { DatabaseSync } from "./sqliteDatabase";
import type {
  EventSetPreparationConfig,
  EventSetPreparationJob,
  EventSetPreparationTask,
  PreparationTaskStatus,
} from "./eventSetDomain";

export function preparationTaskFromRow(
  row: Record<string, unknown>,
): EventSetPreparationTask {
  return {
    id: String(row.id),
    eventSetTrackId: String(row.event_set_track_id),
    canonicalTrackId: String(row.canonical_track_id),
    position: Number(row.position),
    title: String(row.title),
    artist: String(row.artist),
    metadataProvenance: stringArray(row.metadata_provenance_json),
    vjBrief: String(row.vj_brief),
    status: String(row.status) as PreparationTaskStatus,
    linkedVisualCount: Number(row.linked_visual_count),
    targetVisualCount: Number(row.target_visual_count),
    sourceKinds: stringArray(row.source_kinds_json),
    errorCode: nullableString(row.error_code),
    attempts: Number(row.attempts),
    discoveryRunId: nullableString(row.discovery_run_id),
    aiRunId: nullableString(row.ai_run_id),
  };
}

export function normalizePreparationConfig(
  input: Partial<EventSetPreparationConfig> = {},
): EventSetPreparationConfig {
  return {
    targetPerTrack: clamp(input.targetPerTrack, 1, 6, 2),
    poolTarget: clamp(input.poolTarget, 1, 100, 24),
    includeDiscovery: input.includeDiscovery !== false,
    includeAi: input.includeAi === true,
    aiBudgetUsd: Math.max(0, Number(input.aiBudgetUsd ?? 0)),
    aiCostConfirmed: input.aiCostConfirmed === true,
    discoveryProviders: input.discoveryProviders?.length
      ? [...new Set(input.discoveryProviders)].slice(0, 4)
      : ["local-folder", "pexels", "pixabay", "youtube"],
    discoveryMinQualityScore: normalizeQualityScore(
      input.discoveryMinQualityScore,
    ),
  };
}

export function parsePreparationConfig(
  value: string,
): EventSetPreparationConfig {
  try {
    return normalizePreparationConfig(
      JSON.parse(value) as Partial<EventSetPreparationConfig>,
    );
  } catch {
    return normalizePreparationConfig();
  }
}

export function finalPreparationStatus(
  counts: { readyTracks: number; totalTracks: number; poolReady: number },
  config: EventSetPreparationConfig,
): EventSetPreparationStatus {
  if (
    counts.readyTracks === counts.totalTracks &&
    counts.poolReady >= config.poolTarget
  ) {
    return "ready";
  }
  if (counts.readyTracks > 0 || counts.poolReady > 0) return "partial";
  return "error";
}

export function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

export function rollbackPreparationTransaction(database: DatabaseSync): void {
  try {
    database.exec("ROLLBACK");
  } catch {
    // The transaction may have failed before BEGIN completed.
  }
}

export function isPreparationJob(
  value: EventSetPreparationJob | null,
): value is EventSetPreparationJob {
  return value !== null;
}

function stringArray(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function clamp(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.max(min, Math.min(max, Math.floor(number)))
    : fallback;
}

function normalizeQualityScore(value: unknown): number {
  const number = Number(value ?? 0.6);
  if (!Number.isFinite(number)) return 0.6;
  const ratio = number > 1 ? number / 100 : number;
  return Math.max(0, Math.min(1, ratio));
}
