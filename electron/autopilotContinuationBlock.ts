export type AutopilotContinuationBlockReason =
  "ai-budget" | "ai-provider-unavailable" | "ai-spend-cap" | "source-exhausted";

type AiBudgetSnapshot = {
  committedOrReservedUsd?: number;
  providerBlockReason?: unknown;
  remainingSessionUsd?: number;
};

type AutopilotRequestLike = {
  sourceMetadata?: Record<string, unknown>;
};

type AiFallbackInput = {
  budget: AiBudgetSnapshot;
  hasActiveEventRun: boolean;
  paidProviderAvailable: boolean;
};

export function annotateAutopilotAiFallback<T extends AutopilotRequestLike>(
  request: T,
  input: AiFallbackInput,
): T {
  const metadata = request.sourceMetadata ?? {};

  if (
    !isSetAutopilotScope(metadata) ||
    !truthy(metadata.autopilot_ai_refill_enabled)
  ) {
    return request;
  }

  const reason = autopilotAiFallbackBlockReason(metadata, input);
  const sourceMetadata = {
    ...metadata,
    autopilot_ai_refill_unavailable_reason: reason ?? undefined,
    autopilot_block_reason: reason ?? undefined,
  };

  return { ...request, sourceMetadata };
}

export function normalizeAutopilotBlockReason(
  value: unknown,
): AutopilotContinuationBlockReason | undefined {
  return value === "ai-budget" ||
    value === "ai-provider-unavailable" ||
    value === "ai-spend-cap" ||
    value === "source-exhausted"
    ? value
    : undefined;
}

function autopilotAiFallbackBlockReason(
  metadata: Record<string, unknown>,
  input: AiFallbackInput,
): AutopilotContinuationBlockReason | undefined {
  if (input.hasActiveEventRun) {
    return undefined;
  }

  if (truthy(metadata.autopilot_ai_mock)) {
    return undefined;
  }

  if (!input.paidProviderAvailable) {
    return input.budget.providerBlockReason === "spend-cap"
      ? "ai-spend-cap"
      : "ai-provider-unavailable";
  }

  if (sessionBudgetExhausted(metadata, input.budget)) {
    return "ai-budget";
  }

  return undefined;
}

function sessionBudgetExhausted(
  metadata: Record<string, unknown>,
  budget: AiBudgetSnapshot,
): boolean {
  const remainingSessionUsd = Number(budget.remainingSessionUsd);

  if (Number.isFinite(remainingSessionUsd) && remainingSessionUsd <= 0) {
    return true;
  }

  const localBudgetUsd = Number(metadata.autopilot_ai_budget_usd);
  const baselineUsd = Number(metadata.autopilot_ai_budget_baseline_usd);
  const committedUsd = Number(budget.committedOrReservedUsd);

  if (!Number.isFinite(localBudgetUsd)) {
    return false;
  }

  const spentSinceStart = Math.max(
    0,
    (Number.isFinite(committedUsd) ? committedUsd : 0) -
      (Number.isFinite(baselineUsd) ? baselineUsd : 0),
  );

  return localBudgetUsd - spentSinceStart <= 0;
}

function isSetAutopilotScope(metadata: Record<string, unknown>): boolean {
  const scope = String(metadata.operation_scope ?? "");

  return scope === "set-autopilot" || scope === "set-autopilot-continuation";
}

function truthy(value: unknown): boolean {
  return value === true || value === "true" || value === "1" || value === 1;
}
