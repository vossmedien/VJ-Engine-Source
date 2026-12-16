export type AutopilotAiRefillMetadataInput = {
  budgetBaselineUsd?: number;
  budgetUsd: number;
  confirmedCost: boolean;
  enabled: boolean;
  mock: boolean;
  note?: string;
  notes?: unknown;
  presetIds: readonly string[];
  referenceImageConsentConfirmed?: boolean;
  seconds: number;
  trackContext?: unknown;
};

export function buildAutopilotAiRefillMetadata(
  input: AutopilotAiRefillMetadataInput,
): Record<string, unknown> {
  if (!input.enabled || input.mock) {
    return {};
  }

  return {
    autopilot_ai_budget_baseline_usd: cleanUsd(input.budgetBaselineUsd ?? 0),
    autopilot_ai_budget_usd: cleanUsd(input.budgetUsd),
    autopilot_ai_confirmed_cost: Boolean(input.confirmedCost),
    autopilot_ai_mock: false,
    autopilot_ai_note: input.note,
    autopilot_ai_notes: input.notes,
    autopilot_ai_preset_ids: [...input.presetIds],
    autopilot_ai_reference_image_consent_confirmed: Boolean(
      input.referenceImageConsentConfirmed,
    ),
    autopilot_ai_refill_enabled: true,
    autopilot_ai_refill_min_attempt: 2,
    autopilot_ai_refill_target_count: 1,
    autopilot_ai_seconds: clampSeconds(input.seconds),
    autopilot_ai_track_context: input.trackContext,
  };
}

function cleanUsd(value: number): number {
  return Number.isFinite(value) ? Number(value.toFixed(2)) : 0;
}

function clampSeconds(value: number): number {
  if (!Number.isFinite(value)) {
    return 8;
  }

  return Math.max(3, Math.min(10, Math.round(value)));
}
