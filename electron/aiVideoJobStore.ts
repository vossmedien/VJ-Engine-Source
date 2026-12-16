import fs from "node:fs";
import path from "node:path";
import type { AiVideoJobStatus, EventModeRunStatus } from "./aiVideoJobs";

export type AiVideoJobStoreSnapshot = {
  eventRuns: EventModeRunStatus[];
  jobs: AiVideoJobStatus[];
};

const STORE_VERSION = 1;
const MAX_STORED_JOBS = 80;
const MAX_STORED_EVENT_RUNS = 40;
const INTERRUPTED_JOB_ERROR = "AI job interrupted by app restart.";
const INTERRUPTED_RUN_ERROR = "Autopilot run interrupted by app restart.";

type RawStoreSnapshot = AiVideoJobStoreSnapshot & {
  version?: number;
};

export function readAiVideoJobStore(
  runtimeRoot: string,
): AiVideoJobStoreSnapshot {
  const storePath = aiVideoJobStorePath(runtimeRoot);

  if (!fs.existsSync(storePath)) {
    return emptySnapshot();
  }

  try {
    return sanitizeSnapshot(
      JSON.parse(fs.readFileSync(storePath, "utf8")) as RawStoreSnapshot,
    );
  } catch {
    return emptySnapshot();
  }
}

export function recoverAiVideoJobStore(
  snapshot: AiVideoJobStoreSnapshot,
  completedAt = new Date().toISOString(),
): { changed: boolean; snapshot: AiVideoJobStoreSnapshot } {
  let changed = false;
  const jobs = snapshot.jobs.map((job) => {
    if (job.status !== "queued" && job.status !== "running") {
      return job;
    }

    changed = true;
    return {
      ...job,
      completedAt: job.completedAt ?? completedAt,
      error: job.error ?? INTERRUPTED_JOB_ERROR,
      status: "error" as const,
    };
  });
  const eventRuns = snapshot.eventRuns.map((run) => {
    if (run.status !== "queued" && run.status !== "running") {
      return run;
    }

    changed = true;
    return {
      ...run,
      completedAt: run.completedAt ?? completedAt,
      error: run.error ?? INTERRUPTED_RUN_ERROR,
      status: "error" as const,
    };
  });

  return { changed, snapshot: { eventRuns, jobs } };
}

export function writeAiVideoJobStore(
  runtimeRoot: string,
  snapshot: AiVideoJobStoreSnapshot,
): void {
  const storePath = aiVideoJobStorePath(runtimeRoot);
  const directory = path.dirname(storePath);
  const tempPath = `${storePath}.${process.pid}.tmp`;
  const payload = {
    version: STORE_VERSION,
    ...trimSnapshot(snapshot),
  };

  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, {
    mode: 0o600,
  });
  fs.renameSync(tempPath, storePath);
}

export function aiVideoJobStorePath(runtimeRoot: string): string {
  return path.join(path.resolve(runtimeRoot), "ai-video-jobs.json");
}

function sanitizeSnapshot(value: RawStoreSnapshot): AiVideoJobStoreSnapshot {
  if (!value || typeof value !== "object") {
    return emptySnapshot();
  }

  return trimSnapshot({
    eventRuns: Array.isArray(value.eventRuns)
      ? value.eventRuns.filter(isEventModeRunStatus)
      : [],
    jobs: Array.isArray(value.jobs)
      ? value.jobs.filter(isAiVideoJobStatus)
      : [],
  });
}

function trimSnapshot(
  snapshot: AiVideoJobStoreSnapshot,
): AiVideoJobStoreSnapshot {
  return {
    eventRuns: sortByCreatedAt(snapshot.eventRuns).slice(
      0,
      MAX_STORED_EVENT_RUNS,
    ),
    jobs: sortByCreatedAt(snapshot.jobs).slice(0, MAX_STORED_JOBS),
  };
}

function sortByCreatedAt<TItem extends { createdAt: string }>(
  items: TItem[],
): TItem[] {
  return [...items].sort((left, right) =>
    right.createdAt.localeCompare(left.createdAt),
  );
}

function isAiVideoJobStatus(value: unknown): value is AiVideoJobStatus {
  const record = value && typeof value === "object" ? value : null;

  if (!record) {
    return false;
  }

  return (
    stringField(record, "id").startsWith("aivideo_") &&
    stringField(record, "providerId") === "ai-google" &&
    isJobStatus(stringField(record, "status")) &&
    isJobSource(stringField(record, "source")) &&
    Boolean(stringField(record, "prompt")) &&
    Boolean(stringField(record, "model")) &&
    Number.isFinite(numberField(record, "seconds")) &&
    stringField(record, "createdAt").length > 0
  );
}

function isEventModeRunStatus(value: unknown): value is EventModeRunStatus {
  const record = value && typeof value === "object" ? value : null;

  if (!record) {
    return false;
  }

  return (
    stringField(record, "id").startsWith("event_") &&
    isJobStatus(stringField(record, "status")) &&
    Array.isArray((record as { jobIds?: unknown }).jobIds) &&
    Number.isFinite(numberField(record, "seconds")) &&
    stringField(record, "createdAt").length > 0
  );
}

function isJobStatus(value: string): value is AiVideoJobStatus["status"] {
  return ["queued", "running", "completed", "error", "cancelled"].includes(
    value,
  );
}

function isJobSource(value: string): value is AiVideoJobStatus["source"] {
  return value === "manual" || value === "event-mode";
}

function stringField(record: object, key: string): string {
  const value = (record as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

function numberField(record: object, key: string): number {
  const value = (record as Record<string, unknown>)[key];
  return typeof value === "number" ? value : Number.NaN;
}

function emptySnapshot(): AiVideoJobStoreSnapshot {
  return { eventRuns: [], jobs: [] };
}
