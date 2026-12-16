import type { EventModeRunRequest, EventModePresetId } from "./aiVideoJobs";
import {
  estimateAiVideoCostUsd,
  type AiVideoBudgetSummary,
} from "./aiVideoBudget";
import type { CuratorRunRequest, CuratorRunStatus } from "./curatorJobs";
import { playlistPlaybackCoverageSeconds } from "./playlistCoverage";
import type { PlayerState } from "./playerState";

export type AutopilotAiRefillInput = {
  budget: AiVideoBudgetSummary;
  hasActiveEventRun: boolean;
  paidProviderAvailable: boolean;
  request: CuratorRunRequest;
  run: CuratorRunStatus;
  state: PlayerState;
};

const DEFAULT_REFILL_PRESETS: EventModePresetId[] = [
  "open",
  "party",
  "ambient",
];
const DEFAULT_REFILL_SECONDS = 10;
const DEFAULT_REFILL_TARGET_COUNT = 1;
const DEFAULT_MIN_CONTINUATION_ATTEMPT = 2;
const LARGE_GAP_REFILL_INTERVAL_ATTEMPTS = 3;
const LARGE_GAP_REFILL_SECONDS = 20 * 60;
const MAX_REFILL_TARGET_COUNT = 3;

export function autopilotAiRefillRequest(
  input: AutopilotAiRefillInput,
): EventModeRunRequest | null {
  const metadata = input.request.sourceMetadata ?? {};
  const scope = String(metadata.operation_scope ?? "");

  if (
    input.hasActiveEventRun ||
    input.run.status !== "completed" ||
    (scope !== "set-autopilot" && scope !== "set-autopilot-continuation") ||
    !truthy(metadata.autopilot_ai_refill_enabled)
  ) {
    return null;
  }

  const targetDurationSeconds = positiveNumber(
    input.request.targetDurationSeconds,
  );
  const playlistDuration = playlistDurationSeconds(input.state);

  if (!targetDurationSeconds || playlistDuration >= targetDurationSeconds) {
    return null;
  }

  if (
    !autopilotNeedsAiRefill(
      metadata,
      playlistDuration,
      input.run,
      targetDurationSeconds,
    )
  ) {
    return null;
  }

  const confirmedCost = truthy(metadata.autopilot_ai_confirmed_cost);
  const mock = truthy(metadata.autopilot_ai_mock);
  if (!confirmedCost || (!mock && !input.paidProviderAvailable)) {
    return null;
  }

  const seconds = clampInt(
    metadata.autopilot_ai_seconds,
    DEFAULT_REFILL_SECONDS,
    10,
    DEFAULT_REFILL_SECONDS,
  );
  const configuredTargetCount = clampInt(
    metadata.autopilot_ai_refill_target_count,
    1,
    MAX_REFILL_TARGET_COUNT,
    DEFAULT_REFILL_TARGET_COUNT,
  );
  const missingClipCount = Math.ceil(
    Math.max(0, targetDurationSeconds - playlistDuration) / seconds,
  );
  const targetCount = Math.min(
    MAX_REFILL_TARGET_COUNT,
    Math.max(configuredTargetCount, missingClipCount),
  );

  if (
    !paidBudgetAllowsRefill({
      budget: input.budget,
      localBudgetUsd: positiveNumber(metadata.autopilot_ai_budget_usd),
      mock,
      reservedBaselineUsd: nonNegativeNumber(
        metadata.autopilot_ai_budget_baseline_usd,
      ),
      seconds,
      targetCount,
    })
  ) {
    return null;
  }

  return {
    confirmedCost,
    mock,
    note: optionalText(metadata.autopilot_ai_note, 320),
    notes: metadata.autopilot_ai_notes,
    playNext: true,
    presetIds: presetIds(metadata.autopilot_ai_preset_ids),
    referenceImageConsentConfirmed: truthy(
      metadata.autopilot_ai_reference_image_consent_confirmed,
    ),
    seconds,
    targetCount,
    trackContext: metadata.autopilot_ai_track_context,
  };
}

function autopilotNeedsAiRefill(
  metadata: Record<string, unknown>,
  playlistDuration: number,
  run: CuratorRunStatus,
  targetDurationSeconds: number,
): boolean {
  const attempt = clampInt(metadata.autopilot_continuation_attempt, 0, 100, 0);
  const minAttempt = clampInt(
    metadata.autopilot_ai_refill_min_attempt,
    1,
    12,
    DEFAULT_MIN_CONTINUATION_ATTEMPT,
  );

  if (attempt < minAttempt) {
    return false;
  }

  if (!runDurationProgressed(metadata, playlistDuration)) {
    return true;
  }

  void run;
  const missingDurationSeconds = targetDurationSeconds - playlistDuration;

  return (
    missingDurationSeconds >= LARGE_GAP_REFILL_SECONDS &&
    attempt % LARGE_GAP_REFILL_INTERVAL_ATTEMPTS === 0
  );
}

function paidBudgetAllowsRefill({
  budget,
  localBudgetUsd,
  mock,
  reservedBaselineUsd,
  seconds,
  targetCount,
}: {
  budget: AiVideoBudgetSummary;
  localBudgetUsd: number | null;
  mock: boolean;
  reservedBaselineUsd: number;
  seconds: number;
  targetCount: number;
}): boolean {
  if (mock) {
    return true;
  }

  const refillCost = estimateAiVideoCostUsd(seconds) * targetCount;
  const runUsedUsd = Math.max(
    0,
    budget.committedOrReservedUsd - reservedBaselineUsd,
  );
  const localRemaining =
    localBudgetUsd === null
      ? Number.POSITIVE_INFINITY
      : Math.max(0, localBudgetUsd - runUsedUsd);

  return refillCost <= Math.min(localRemaining, budget.remainingSessionUsd);
}

function runDurationProgressed(
  metadata: Record<string, unknown>,
  playlistDuration: number,
): boolean {
  const previousDuration = positiveNumber(
    metadata.autopilot_current_duration_seconds,
  );

  return Boolean(previousDuration && playlistDuration > previousDuration + 1);
}

function presetIds(value: unknown): EventModePresetId[] {
  if (!Array.isArray(value)) {
    return DEFAULT_REFILL_PRESETS;
  }

  const ids = value
    .map((item) => optionalText(item, 40))
    .filter((item): item is EventModePresetId => Boolean(item));

  return ids.length ? ids : DEFAULT_REFILL_PRESETS;
}

function truthy(value: unknown): boolean {
  return value === true || value === "true" || value === "1" || value === 1;
}

function optionalText(value: unknown, maxLength: number): string | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text.slice(0, maxLength) : undefined;
}

function playlistDurationSeconds(state: PlayerState): number {
  return playlistPlaybackCoverageSeconds(state.playlist, {
    maxClipLoops: state.visual.settings.maxClipLoops,
  });
}

function positiveNumber(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function nonNegativeNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
}

function clampInt(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return fallback;
  }

  return Math.max(min, Math.min(max, Math.floor(number)));
}
