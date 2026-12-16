import type { Messages } from "../i18n";

export type OperationFeedbackTone = "info" | "success" | "error";

export type OperationFeedback = {
  id: string;
  tone: OperationFeedbackTone;
  title: string;
  detail: string;
};

export function nextFeedbackItems(
  messages: Messages,
  current: OperationFeedback[],
  feedback: Omit<OperationFeedback, "id">,
): OperationFeedback[] {
  const terminalAiFeedback =
    feedback.title === messages.operations.feedback.aiCompleted ||
    feedback.title === messages.operations.feedback.aiFailed ||
    feedback.title === messages.operations.feedback.cancelled;
  const startTitles = [
    messages.operations.feedback.aiStarted,
    messages.operations.feedback.aiMockStarted,
  ];

  return [
    {
      ...feedback,
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    },
    ...(terminalAiFeedback
      ? current.filter((item) => !startTitles.includes(item.title))
      : current),
  ].slice(0, 4);
}

export function feedbackForCuratorRun(
  messages: Messages,
  run: CuratorRunStatus,
): Omit<OperationFeedback, "id"> | null {
  if (run.status === "completed") {
    if (run.operationScope === "set-autopilot-continuation") {
      return {
        tone: "success",
        title: messages.operations.autopilotContinuationTitle,
        detail: `${autopilotContinuationStatusDetail(
          messages,
          run,
        )} ${curatorSummaryDetail(messages, run.summary)}`,
      };
    }

    if (run.operationScope === "set-autopilot") {
      return {
        tone: "success",
        title: messages.operations.tabAutopilot,
        detail: curatorSummaryDetail(messages, run.summary),
      };
    }

    return {
      tone: "success",
      title: messages.operations.feedback.discoveryCompleted,
      detail: curatorSummaryDetail(messages, run.summary),
    };
  }

  if (run.status === "error") {
    return {
      tone: "error",
      title: messages.operations.feedback.discoveryFailed,
      detail: run.error ?? messages.operations.feedback.unknownError,
    };
  }

  if (run.status === "cancelled") {
    return cancelledFeedback(messages);
  }

  return null;
}

export function feedbackForAiJob(
  messages: Messages,
  job: AiVideoJobStatus,
): Omit<OperationFeedback, "id"> | null {
  if (job.status === "completed") {
    return {
      tone: "success",
      title: messages.operations.feedback.aiCompleted,
      detail: formatText(messages.operations.feedback.aiCompletedDetail, {
        title: job.title ?? shortPromptTitle(job.prompt),
        seconds: job.seconds,
      }),
    };
  }

  if (job.status === "error") {
    return {
      tone: "error",
      title: messages.operations.feedback.aiFailed,
      detail: job.error ?? messages.operations.feedback.unknownError,
    };
  }

  if (job.status === "cancelled") {
    return cancelledFeedback(messages);
  }

  return null;
}

export function feedbackForEventRun(
  messages: Messages,
  run: EventModeRunStatus,
): Omit<OperationFeedback, "id"> | null {
  if (run.status === "completed") {
    return {
      tone: "success",
      title: messages.operations.feedback.eventCompleted,
      detail: formatText(messages.operations.feedback.eventCompletedDetail, {
        count: run.jobIds.length,
      }),
    };
  }

  if (run.status === "error") {
    return {
      tone: "error",
      title: messages.operations.feedback.eventFailed,
      detail: run.error ?? messages.operations.feedback.unknownError,
    };
  }

  if (run.status === "cancelled") {
    return cancelledFeedback(messages);
  }

  return null;
}

export function formatText(
  template: string,
  values: Record<string, string | number>,
): string {
  return Object.entries(values).reduce(
    (result, [key, value]) => result.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function autopilotContinuationStatusDetail(
  messages: Messages,
  run: CuratorRunStatus,
): string {
  const detail = formatText(messages.operations.autopilotContinuationDetail, {
    attempt: run.operationAttempt ?? 1,
    max: run.operationMaxAttempts ?? 3,
    missingMinutes: formatMinutes(run.operationMissingDurationSeconds ?? 0),
  });
  const blockedDetail = autopilotContinuationBlockedDetail(messages, run);

  if (blockedDetail) {
    return `${detail} ${blockedDetail}`;
  }

  if (autopilotContinuationExhausted(run)) {
    return `${detail} ${messages.operations.autopilotContinuationExhaustedDetail}`;
  }

  return detail;
}

function autopilotContinuationBlockedDetail(
  messages: Messages,
  run: CuratorRunStatus,
): string {
  if (!autopilotContinuationBlocked(run)) {
    return "";
  }

  const reason =
    run.operationBlockReason === "ai-budget"
      ? messages.operations.autopilotContinuationBlockReasons.aiBudget
      : run.operationBlockReason === "ai-provider-unavailable"
        ? messages.operations.autopilotContinuationBlockReasons
            .aiProviderUnavailable
        : run.operationBlockReason === "ai-spend-cap"
          ? messages.operations.autopilotContinuationBlockReasons.aiSpendCap
          : run.operationBlockReason === "source-exhausted"
            ? messages.operations.autopilotContinuationBlockReasons
                .sourceExhausted
            : messages.operations.autopilotContinuationExhaustedDetail;

  return formatText(messages.operations.autopilotContinuationBlockedDetail, {
    reason,
  });
}

function autopilotContinuationBlocked(run: CuratorRunStatus): boolean {
  const stalled = Number(run.operationStalledAttempts);
  const maxStalled = Number(run.operationMaxStalledAttempts);

  return (
    run.status === "completed" &&
    Number.isFinite(stalled) &&
    Number.isFinite(maxStalled) &&
    stalled >= maxStalled &&
    Number(run.operationMissingDurationSeconds) > 0
  );
}

function autopilotContinuationExhausted(run: CuratorRunStatus): boolean {
  const attempt = Number(run.operationAttempt);
  const max = Number(run.operationMaxAttempts);
  const missingSeconds = Number(run.operationMissingDurationSeconds);

  return (
    run.status === "completed" &&
    Number.isFinite(attempt) &&
    Number.isFinite(max) &&
    Number.isFinite(missingSeconds) &&
    attempt >= max &&
    missingSeconds > 0
  );
}

function formatMinutes(seconds: number): string {
  const minutes = Math.max(0, seconds / 60);
  const rounded = Math.round(minutes * 10) / 10;

  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function curatorSummaryDetail(
  messages: Messages,
  summary: unknown,
): string {
  const record = recordFromUnknown(summary);

  if (!record) {
    return messages.operations.feedback.discoveryCompletedDetailUnknown;
  }

  const baseDetail = baseCuratorSummaryDetail(messages, record);
  const deliveredClipCount = curatorSummaryDeliveredClipCount(record);
  const diagnostics = curatorSummaryDiagnosticText(record);
  const detail =
    deliveredClipCount > 0
      ? `${messages.operations.autopilotDiscoveryClips}: ${
          deliveredClipCount
        }. ${baseDetail}`
      : baseDetail;

  if (!diagnostics) {
    return detail;
  }

  return `${detail} ${diagnostics}`;
}

export function curatorSummaryDiagnosticParts(summary: unknown): string[] {
  const record = recordFromUnknown(summary);

  return record ? diagnosticPartsFromCuratorRecord(record).slice(0, 4) : [];
}

export function curatorSummaryDeliveredClipCount(summary: unknown): number {
  const record = recordFromUnknown(summary);

  if (!record) {
    return 0;
  }

  const assetIds = record.ready_asset_ids;

  if (!Array.isArray(assetIds)) {
    return 0;
  }

  return new Set(
    assetIds.map((assetId) => String(assetId ?? "").trim()).filter(Boolean),
  ).size;
}

function curatorSummaryDiagnosticText(record: Record<string, unknown>): string {
  const parts = diagnosticPartsFromCuratorRecord(record).slice(0, 4);

  return parts.length ? `Details: ${parts.join(", ")}.` : "";
}

function diagnosticPartsFromCuratorRecord(
  record: Record<string, unknown>,
): string[] {
  const counts = recordFromUnknown(record.candidate_status_counts);
  const providerErrors = recordFromUnknown(record.provider_errors);
  const countParts = counts ? statusCountParts(counts) : [];
  const errorParts = providerErrors ? providerErrorParts(providerErrors) : [];
  const qualityFiltered = Number(record.quality_filtered);
  const hasQualityFilteredCount = countParts.some((part) =>
    part.startsWith("quality-filtered "),
  );

  if (
    Number.isFinite(qualityFiltered) &&
    qualityFiltered > 0 &&
    !hasQualityFilteredCount
  ) {
    countParts.push(`quality-filtered ${qualityFiltered}`);
  }

  return [...countParts, ...errorParts];
}

function statusCountParts(record: Record<string, unknown>): string[] {
  return Object.entries(record)
    .filter(([status]) => status !== "ready" && status !== "fallback-ready")
    .map(([status, count]) => [status, Number(count)] as const)
    .filter(([, count]) => Number.isFinite(count) && count > 0)
    .sort((left, right) => right[1] - left[1])
    .map(([status, count]) => `${status} ${count}`);
}

function providerErrorParts(record: Record<string, unknown>): string[] {
  return Object.entries(record)
    .map(
      ([providerId, error]) =>
        [providerId, String(error || "").trim()] as const,
    )
    .filter(([, error]) => Boolean(error))
    .map(([providerId, error]) => `${providerId}: ${shortDiagnostic(error)}`);
}

function shortDiagnostic(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();

  return normalized.length > 90 ? `${normalized.slice(0, 87)}...` : normalized;
}

function baseCuratorSummaryDetail(
  messages: Messages,
  record: Record<string, unknown>,
): string {
  return formatText(messages.operations.feedback.discoveryCompletedDetail, {
    downloads: firstNumberFromRecord(record, [
      "downloads_completed",
      "downloads_attempted",
    ]),
    selected: numberFromRecord(record, "candidates_selected"),
    ready: numberFromRecord(record, "ready_assets"),
  });
}

function cancelledFeedback(messages: Messages): Omit<OperationFeedback, "id"> {
  return {
    tone: "info",
    title: messages.operations.feedback.cancelled,
    detail: formatText(messages.operations.feedback.cancelledDetail, {
      count: 1,
    }),
  };
}

function recordFromUnknown(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function numberFromRecord(
  record: Record<string, unknown>,
  key: string,
): string {
  const value = Number(record[key]);
  return Number.isFinite(value) ? String(value) : "0";
}

function firstNumberFromRecord(
  record: Record<string, unknown>,
  keys: string[],
): string {
  for (const key of keys) {
    const value = Number(record[key]);

    if (Number.isFinite(value)) {
      return String(value);
    }
  }

  return "0";
}

function shortPromptTitle(prompt: string): string {
  return `AI ${prompt.replace(/\s+/g, " ").trim()}`.slice(0, 80);
}
