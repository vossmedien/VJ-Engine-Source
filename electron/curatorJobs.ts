import crypto from "node:crypto";
import {
  normalizeAutopilotBlockReason,
  type AutopilotContinuationBlockReason,
} from "./autopilotContinuationBlock";
import { reconcileStaleCuratorRuns } from "./curatorRunReconciliation";
import { workerFailureMessage } from "./workerFailure";
import type { WorkerRunResult, WorkerRunner } from "./workerRunner";

export type CuratorRunRequest = {
  cacheQuotaMb?: number;
  style?: string;
  providers?: string[];
  targetCount?: number;
  targetDurationSeconds?: number;
  maxDownloads?: number;
  perQueryLimit?: number;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
  minQualityScore?: number;
  rejectTags?: string[];
  sourceMetadata?: Record<string, unknown>;
  timeoutSeconds?: number;
};

export type CuratorRunStatus = {
  id: string;
  status: "running" | "completed" | "error" | "cancelled";
  style: string;
  providers: string[];
  operationAttempt?: number;
  operationBatchTargetCount?: number;
  operationBlockReason?: AutopilotContinuationBlockReason;
  operationCurrentDurationSeconds?: number;
  operationMaxAttempts?: number;
  operationMaxStalledAttempts?: number;
  operationMissingDurationSeconds?: number;
  operationParentId?: string;
  operationScope?:
    "set-autopilot" | "set-autopilot-continuation" | "track-pregeneration";
  operationTitle?: string;
  operationStalledAttempts?: number;
  createdAt: string;
  completedAt?: string;
  summary?: unknown;
  error?: string;
  workerExitCode?: number | null;
  workerExitSignal?: NodeJS.Signals | null;
  workerTimeoutMs?: number;
};

const ALLOWED_PROVIDERS = new Set([
  "local-folder",
  "youtube",
  "pexels",
  "pixabay",
]);
const DEFAULT_JOB_TIMEOUT_MS = 180_000;
const WORKER_TIMEOUT_GRACE_MS = 5_000;

export class CuratorJobs {
  private readonly worker: WorkerRunner;
  private readonly dataDir: string;
  private readonly jobs = new Map<string, CuratorRunStatus>();
  private readonly activeRuns = new Map<string, { cancel: () => void }>();
  private readonly onCompleted: (
    run: CuratorRunStatus,
    request: CuratorRunRequest,
  ) => void;
  private readonly timeoutMs: number;

  constructor(options: {
    worker: WorkerRunner;
    dataDir: string;
    onCompleted: (run: CuratorRunStatus, request: CuratorRunRequest) => void;
    timeoutMs?: number;
  }) {
    this.worker = options.worker;
    this.dataDir = options.dataDir;
    this.onCompleted = options.onCompleted;
    this.timeoutMs = clampNumber(
      options.timeoutMs,
      1,
      3_600_000,
      DEFAULT_JOB_TIMEOUT_MS,
    );
    reconcileStaleCuratorRuns(this.dataDir);
  }

  start(request: CuratorRunRequest = {}): CuratorRunStatus {
    const workerTimeoutMs = curatorTimeoutMs(
      request.timeoutSeconds,
      this.timeoutMs,
    );
    const job: CuratorRunStatus = {
      id: `curator_${crypto.randomUUID().replaceAll("-", "")}`,
      status: "running",
      style: cleanStyle(request.style),
      providers: cleanProviders(request.providers),
      ...operationMetadata(request.sourceMetadata),
      createdAt: new Date().toISOString(),
      workerTimeoutMs,
    };

    this.jobs.set(job.id, job);
    void this.run(job, request);
    return job;
  }

  completeWithoutWorker(
    request: CuratorRunRequest,
    skipReason: string,
  ): CuratorRunStatus {
    const completedAt = new Date().toISOString();
    const job: CuratorRunStatus = {
      id: `curator_${crypto.randomUUID().replaceAll("-", "")}`,
      status: "completed",
      style: cleanStyle(request.style),
      providers: cleanProviders(request.providers),
      ...operationMetadata(request.sourceMetadata),
      createdAt: completedAt,
      completedAt,
      summary: { skip_reason: skipReason, skipped: true },
    };

    this.jobs.set(job.id, job);
    return job;
  }

  list(limit?: number): CuratorRunStatus[] {
    const sorted = [...this.jobs.values()].sort((left, right) =>
      right.createdAt.localeCompare(left.createdAt),
    );

    if (limit === undefined) {
      return sorted;
    }

    const activeCount = sorted.filter((run) => run.status === "running").length;
    let completedSlots = Math.max(0, Math.floor(limit) - activeCount);

    return sorted.filter((run) => {
      if (run.status === "running") {
        return true;
      }

      if (completedSlots <= 0) {
        return false;
      }

      completedSlots -= 1;
      return true;
    });
  }

  get(id: string): CuratorRunStatus | null {
    return this.jobs.get(id) ?? null;
  }

  cancel(id: string): CuratorRunStatus | null {
    const job = this.jobs.get(id);

    if (!job || job.status !== "running") {
      return job ?? null;
    }

    const cancelled = {
      ...job,
      status: "cancelled" as const,
      completedAt: new Date().toISOString(),
    };

    this.jobs.set(id, cancelled);
    this.activeRuns.get(id)?.cancel();
    this.activeRuns.delete(id);
    return cancelled;
  }

  private async run(
    job: CuratorRunStatus,
    request: CuratorRunRequest,
  ): Promise<void> {
    const args = [
      "curator",
      "run",
      "--data-dir",
      this.dataDir,
      "--cache-quota-mb",
      String(clampInt(request.cacheQuotaMb, 0, 8192, 1024)),
      "--style",
      job.style,
      "--target-count",
      String(clampInt(request.targetCount, 1, 160, 8)),
      "--max-downloads",
      String(clampInt(request.maxDownloads, 1, 200, 3)),
      "--per-query-limit",
      String(clampInt(request.perQueryLimit, 1, 80, 4)),
      "--min-candidate-duration-seconds",
      String(clampNumber(request.minDurationSeconds, 10, 900, 30)),
      "--max-candidate-duration-seconds",
      String(clampNumber(request.maxDurationSeconds, 30, 1800, 420)),
      "--min-quality-score",
      String(clampNumber(request.minQualityScore, 0, 1, 0.35)),
    ];

    for (const provider of job.providers) {
      args.push("--provider", provider);
    }

    for (const tag of cleanTags(request.rejectTags ?? ["static"])) {
      args.push("--reject-tag", tag);
    }

    const sourceMetadata = request.sourceMetadata
      ? { ...request.sourceMetadata, curator_style: job.style }
      : undefined;

    if (sourceMetadata) {
      args.push("--source-metadata-json", JSON.stringify(sourceMetadata));
    }

    const jobTimeoutMs = job.workerTimeoutMs ?? this.timeoutMs;
    const handle = this.worker.runCancellable(
      args,
      jobTimeoutMs + WORKER_TIMEOUT_GRACE_MS,
    );
    const timeout = setTimeout(() => {
      if (this.jobs.get(job.id)?.status !== "running") {
        return;
      }

      this.jobs.set(job.id, {
        ...job,
        status: "error",
        completedAt: new Date().toISOString(),
        error: "curator_job_timeout",
      });
      handle.cancel();
      this.activeRuns.delete(job.id);
    }, jobTimeoutMs);

    if (typeof timeout === "object" && "unref" in timeout) {
      timeout.unref();
    }

    this.activeRuns.set(job.id, {
      cancel: () => {
        clearTimeout(timeout);
        handle.cancel();
      },
    });

    let workerResult: WorkerRunResult | null = null;

    try {
      workerResult = await handle.promise;
      const summary = parseWorkerJson(workerResult);

      if (this.jobs.get(job.id)?.status !== "running") {
        return;
      }

      const completed = {
        ...job,
        status: "completed",
        completedAt: new Date().toISOString(),
        summary,
      } as const;

      this.jobs.set(job.id, completed);
      this.onCompleted(completed, request);
    } catch (error) {
      if (this.jobs.get(job.id)?.status !== "running") {
        return;
      }

      this.jobs.set(job.id, {
        ...job,
        status: "error",
        completedAt: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
        ...(workerResult && workerResult.code !== 0
          ? {
              workerExitCode: workerResult.code,
              workerExitSignal: workerResult.signal ?? null,
            }
          : {}),
      });
    } finally {
      clearTimeout(timeout);
      this.activeRuns.delete(job.id);
    }
  }
}

function operationMetadata(
  sourceMetadata: Record<string, unknown> | undefined,
): Pick<
  CuratorRunStatus,
  | "operationAttempt"
  | "operationBatchTargetCount"
  | "operationBlockReason"
  | "operationCurrentDurationSeconds"
  | "operationMaxAttempts"
  | "operationMaxStalledAttempts"
  | "operationMissingDurationSeconds"
  | "operationParentId"
  | "operationScope"
  | "operationStalledAttempts"
  | "operationTitle"
> {
  if (!sourceMetadata) {
    return {};
  }

  if (sourceMetadata.operation_scope === "track-pregeneration") {
    return {
      operationParentId: cleanOptionalText(
        sourceMetadata.track_pregeneration_run_id,
        96,
      ),
      operationScope: "track-pregeneration",
      operationTitle: cleanOptionalText(sourceMetadata.operation_title, 160),
    };
  }

  if (sourceMetadata.operation_scope === "set-autopilot") {
    return {
      operationBatchTargetCount: cleanOptionalNumber(
        sourceMetadata.autopilot_batch_target_count,
      ),
      operationCurrentDurationSeconds: cleanOptionalNumber(
        sourceMetadata.autopilot_current_duration_seconds,
      ),
      operationMissingDurationSeconds: cleanOptionalNumber(
        sourceMetadata.autopilot_missing_duration_seconds,
      ),
      operationScope: "set-autopilot",
      operationTitle: cleanOptionalText(sourceMetadata.operation_title, 160),
    };
  }

  if (sourceMetadata.operation_scope === "set-autopilot-continuation") {
    return {
      operationAttempt: cleanOptionalNumber(
        sourceMetadata.autopilot_continuation_attempt,
      ),
      operationBatchTargetCount: cleanOptionalNumber(
        sourceMetadata.autopilot_batch_target_count,
      ),
      operationBlockReason: normalizeAutopilotBlockReason(
        sourceMetadata.autopilot_block_reason,
      ),
      operationCurrentDurationSeconds: cleanOptionalNumber(
        sourceMetadata.autopilot_current_duration_seconds,
      ),
      operationMaxAttempts: cleanOptionalNumber(
        sourceMetadata.autopilot_max_continuation_attempts,
      ),
      operationMaxStalledAttempts: cleanOptionalNumber(
        sourceMetadata.autopilot_max_stalled_attempts,
      ),
      operationMissingDurationSeconds: cleanOptionalNumber(
        sourceMetadata.autopilot_missing_duration_seconds,
      ),
      operationStalledAttempts: cleanOptionalNumber(
        sourceMetadata.autopilot_stalled_attempts,
      ),
      operationParentId: cleanOptionalText(
        sourceMetadata.parent_curator_run_id,
        96,
      ),
      operationScope: "set-autopilot-continuation",
      operationTitle: cleanOptionalText(sourceMetadata.operation_title, 160),
    };
  }

  return {};
}

function cleanOptionalText(
  value: unknown,
  maxLength: number,
): string | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text.slice(0, maxLength) : undefined;
}

function cleanOptionalNumber(value: unknown): number | undefined {
  const number = Number(value);

  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

function parseWorkerJson(result: WorkerRunResult): unknown {
  if (result.code !== 0) {
    throw new Error(workerFailureMessage(result));
  }

  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error("Worker did not return valid JSON.");
  }
}

function cleanProviders(providers: string[] | undefined): string[] {
  const selected = (providers ?? ["youtube"]).filter((provider) =>
    ALLOWED_PROVIDERS.has(provider),
  );

  return selected.length ? selected : ["youtube"];
}

function cleanStyle(style: string | undefined): string {
  const candidate = String(style ?? "open+real-video").trim();
  return candidate.replace(/[^\w+, -]/g, "").slice(0, 120) || "open";
}

function cleanTags(tags: string[]): string[] {
  return tags
    .map((tag) => tag.trim().replace(/[^\w-]/g, ""))
    .filter(Boolean)
    .slice(0, 12);
}

function clampInt(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  return Math.round(clampNumber(value, min, max, fallback));
}

function clampNumber(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  const candidate = Number(value);

  if (!Number.isFinite(candidate)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, candidate));
}

function curatorTimeoutMs(
  requestTimeoutSeconds: number | undefined,
  fallbackMs: number,
): number {
  return Math.round(
    clampNumber(requestTimeoutSeconds, 10, 3_600, fallbackMs / 1000) * 1000,
  );
}
