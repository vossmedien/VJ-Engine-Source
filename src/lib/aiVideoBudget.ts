type AiVideoBudgetJob = Pick<
  AiVideoJobStatus,
  "error" | "estimatedCostUsd" | "mock" | "status"
>;

type AiVideoProviderBlockReason = "spend-cap";

export const AI_VIDEO_COST_PER_SECOND_USD = 0.1;
export const AI_VIDEO_MAX_SESSION_COST_USD = 10;
const PROVIDER_SPEND_CAP_ERROR_TERMS = [
  "429",
  "billing",
  "budget",
  "insufficient credits",
  "monthly limit",
  "quota",
  "resource_exhausted",
  "spend cap",
  "spending cap",
] as const;

export function summarizeAiVideoBudget(
  jobs: readonly AiVideoBudgetJob[],
  updatedAt = new Date().toISOString(),
): AiVideoBudgetSummary {
  let completedPaidUsd = 0;
  let failedPaidUsd = 0;
  let paidJobs = 0;
  let providerBlockReason: AiVideoProviderBlockReason | null = null;
  let reservedPaidUsd = 0;

  for (const job of jobs) {
    if (job.mock) {
      continue;
    }

    const cost = normalizeUsd(job.estimatedCostUsd);
    paidJobs += 1;

    if (job.status === "completed") {
      completedPaidUsd += cost;
    } else if (job.status === "queued" || job.status === "running") {
      reservedPaidUsd += cost;
    } else if (job.status === "error") {
      failedPaidUsd += cost;
      providerBlockReason ??= providerBlockReasonFromError(job.error);
    }
  }

  const committedOrReservedUsd = roundUsd(completedPaidUsd + reservedPaidUsd);

  return {
    completedPaidUsd: roundUsd(completedPaidUsd),
    committedOrReservedUsd,
    costPerSecondUsd: AI_VIDEO_COST_PER_SECOND_USD,
    failedPaidUsd: roundUsd(failedPaidUsd),
    maxJobCostUsd: 1.5,
    paidJobs,
    providerBlocked: providerBlockReason !== null,
    providerBlockReason,
    remainingSessionUsd: roundUsd(
      Math.max(0, AI_VIDEO_MAX_SESSION_COST_USD - committedOrReservedUsd),
    ),
    reservedPaidUsd: roundUsd(reservedPaidUsd),
    sessionBudgetUsd: AI_VIDEO_MAX_SESSION_COST_USD,
    totalJobs: jobs.length,
    updatedAt,
  };
}

export function paidAiBudgetExceeded({
  budget,
  estimatedCostUsd,
  runBudgetUsd,
}: {
  budget: AiVideoBudgetSummary | null;
  estimatedCostUsd: number;
  runBudgetUsd: number;
}): boolean {
  return estimatedCostUsd > availablePaidAiBudgetUsd(runBudgetUsd, budget);
}

export function availablePaidAiBudgetUsd(
  runBudgetUsd: number,
  budget: AiVideoBudgetSummary | null,
): number {
  const localBudget = normalizeUsd(runBudgetUsd);
  const sessionBudget = budget
    ? normalizeUsd(budget.remainingSessionUsd)
    : null;

  return sessionBudget === null
    ? localBudget
    : Math.min(localBudget, sessionBudget);
}

function providerBlockReasonFromError(
  message: unknown,
): AiVideoProviderBlockReason | null {
  const text = String(message ?? "").toLowerCase();

  if (PROVIDER_SPEND_CAP_ERROR_TERMS.some((term) => text.includes(term))) {
    return "spend-cap";
  }

  return null;
}

function normalizeUsd(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function roundUsd(value: number): number {
  return Number(value.toFixed(2));
}
