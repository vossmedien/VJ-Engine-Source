import type { AiVideoJobStatus, EventModeRunStatus } from "./aiVideoJobs";

export function hydrateEventRunStatus(
  run: EventModeRunStatus,
  jobsById: Map<string, AiVideoJobStatus>,
): EventModeRunStatus {
  const jobs = run.jobIds
    .map((jobId) => jobsById.get(jobId))
    .filter((job): job is AiVideoJobStatus => Boolean(job));

  if (!jobs.length) {
    return run;
  }

  const active = jobs.some(
    (job) => job.status === "queued" || job.status === "running",
  );
  const completed = jobs.every((job) => job.status === "completed");
  const cancelled = jobs.every((job) => job.status === "cancelled");
  const terminal = jobs.every(
    (job) =>
      job.status === "completed" ||
      job.status === "error" ||
      job.status === "cancelled",
  );
  const completedAt = jobs
    .map((job) => job.completedAt)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);
  const assetIds = uniqueAssetIds(jobs);
  const status =
    completed || (terminal && assetIds.length > 0)
      ? "completed"
      : cancelled || run.status === "cancelled"
        ? "cancelled"
        : active
          ? "running"
          : terminal
            ? "error"
            : run.status;

  return {
    ...run,
    ...(assetIds.length ? { assetIds } : {}),
    status,
    completedAt:
      status === "completed" || status === "error" || status === "cancelled"
        ? completedAt
        : undefined,
    error: run.error ?? jobs.find((job) => job.error)?.error,
  };
}

function uniqueAssetIds(jobs: AiVideoJobStatus[]): string[] {
  return [
    ...new Set(
      jobs
        .map((job) => job.assetId)
        .filter((assetId): assetId is string => Boolean(assetId)),
    ),
  ];
}
