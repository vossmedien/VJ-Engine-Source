export function summarizeRuns(runs) {
  return runs.slice(0, 12).map((run) => {
    const summary = recordFromUnknown(run?.summary);

    return {
      attempt: run.operationAttempt ?? null,
      blockReason: run.operationBlockReason ?? null,
      candidateStatusCounts: numericRecord(
        recordFromUnknown(summary?.candidate_status_counts),
      ),
      candidatesSeen: summaryNumber(summary, "candidates_seen"),
      candidatesSelected: summaryNumber(summary, "candidates_selected"),
      downloadsAttempted: summaryNumber(summary, "downloads_attempted"),
      id: run.id,
      operationScope: run.operationScope ?? null,
      parentId: run.operationParentId ?? null,
      providerErrors: providerErrors(run, summary),
      providers: run.providers,
      readyAssetIds: arrayOfStrings(summary?.ready_asset_ids),
      stalledAttempts: run.operationStalledAttempts ?? null,
      status: run.status,
      workerExitCode: run.workerExitCode ?? null,
      workerExitSignal: run.workerExitSignal ?? null,
      workerTimeoutMs: run.workerTimeoutMs ?? null,
    };
  });
}

function providerErrors(run, summary) {
  const errors = {
    ...(recordFromUnknown(summary?.provider_errors) ?? {}),
  };

  if (run.status === "error" && run.error) {
    errors[run.id] = run.error;
  }

  return errors;
}

function recordFromUnknown(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return null;
  }

  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function numericRecord(value) {
  return Object.fromEntries(
    Object.entries(value ?? {}).flatMap(([key, rawValue]) => {
      const number = Number(rawValue);
      return key && Number.isFinite(number) ? [[key, number]] : [];
    }),
  );
}

function summaryNumber(summary, key) {
  const value = Number(summary?.[key]);
  return Number.isFinite(value) ? value : 0;
}

function arrayOfStrings(value) {
  return Array.isArray(value) ? value.map(String).filter(Boolean) : [];
}
