import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import type {
  RuntimeHardeningState,
  RuntimeHealthIssue,
  RuntimeHealthStatus,
  RuntimeWatchdog,
} from "./hardeningState";
import type { PlayerState } from "./playerState";
import type { RemoteServerStatus } from "./remoteServer";

export type RuntimePaths = {
  root: string;
  cache: string;
  logs: string;
  temp: string;
};

export type LogRotationResult = {
  ok: boolean;
  rotated: boolean;
  logBytes: number;
  message: string;
};

export type CacheScanSnapshot = {
  files: number;
  bytes: number;
  truncated: boolean;
  status: "error" | "pending" | "ready";
  error?: string;
};

type JobStats = {
  running: number;
  stale: number;
  errors: number;
};

type SqlValue = string | number | bigint | null | Uint8Array;

const runtimeLogName = "runtime.log";
const maxScanFiles = 20_000;
const defaultScanBatchSize = 128;

export const pendingCacheScan: CacheScanSnapshot = {
  bytes: 0,
  files: 0,
  status: "pending",
  truncated: false,
};

export function appendRuntimeLog(
  paths: RuntimePaths,
  message: string,
  options: { maxBytes?: number; maxFiles?: number } = {},
): LogRotationResult {
  const rotation = rotateRuntimeLog(paths.logs, options);
  const logPath = path.join(paths.logs, runtimeLogName);
  const line = JSON.stringify({ at: new Date().toISOString(), message });

  fs.appendFileSync(logPath, `${line}\n`, { mode: 0o600 });
  return {
    ...rotation,
    logBytes: fs.statSync(logPath).size,
  };
}

export function rotateRuntimeLog(
  logsDir: string,
  options: { maxBytes?: number; maxFiles?: number } = {},
): LogRotationResult {
  fs.mkdirSync(logsDir, { recursive: true });
  const maxBytes = options.maxBytes ?? 1_048_576;
  const maxFiles = Math.max(1, options.maxFiles ?? 4);
  const logPath = path.join(logsDir, runtimeLogName);

  if (!fs.existsSync(logPath)) {
    fs.writeFileSync(logPath, "", { mode: 0o600 });
  }

  const logBytes = fs.statSync(logPath).size;

  if (logBytes <= maxBytes) {
    return {
      ok: true,
      rotated: false,
      logBytes,
      message: "Runtime log within rotation limit.",
    };
  }

  const lastPath = `${logPath}.${maxFiles}`;
  if (fs.existsSync(lastPath)) {
    fs.rmSync(lastPath);
  }

  for (let index = maxFiles - 1; index >= 1; index -= 1) {
    const source = `${logPath}.${index}`;
    const target = `${logPath}.${index + 1}`;

    if (fs.existsSync(source)) {
      fs.renameSync(source, target);
    }
  }

  fs.renameSync(logPath, `${logPath}.1`);
  fs.writeFileSync(logPath, "", { mode: 0o600 });

  return {
    ok: true,
    rotated: true,
    logBytes: 0,
    message: "Runtime log rotated.",
  };
}

export function inspectPartyHardening(
  paths: RuntimePaths,
  state: PlayerState,
  remote: RemoteServerStatus | null,
  logRotation: LogRotationResult,
  cacheScan: CacheScanSnapshot = pendingCacheScan,
): Pick<RuntimeHardeningState, "health" | "watchdogs"> & {
  remoteClients: number;
} {
  const checkedAt = new Date().toISOString();
  const issues: RuntimeHealthIssue[] = [];
  const jobStats = readJobStats(path.join(paths.root, "library.sqlite3"));
  const cacheStatus = statusForCache(cacheScan, issues);
  const libraryStatus = statusForLibrary(paths.root, state, issues);
  const outputStatus = statusForOutput(state, issues);
  const logsStatus = statusForLogs(logRotation, issues);
  const remoteStatus = statusForRemote(remote, issues);
  const workerStatus = statusForWorker(jobStats, issues);
  const health = {
    overall: worstStatus([
      cacheStatus,
      libraryStatus,
      outputStatus,
      logsStatus,
      remoteStatus,
      workerStatus,
    ]),
    cache: cacheStatus,
    library: libraryStatus,
    output: outputStatus,
    logs: logsStatus,
    remote: remoteStatus,
    worker: workerStatus,
    checkedAt,
    cacheBytes: cacheScan.bytes,
    cacheFiles: cacheScan.files,
    issues: issues.slice(0, 8),
  };

  return {
    health,
    watchdogs: buildWatchdogs(checkedAt, remote, jobStats, state),
    remoteClients: remote?.websocketClients ?? 0,
  };
}

export async function scanDirectoryIncrementally(
  root: string,
  options: { batchSize?: number; maxFiles?: number } = {},
): Promise<CacheScanSnapshot> {
  const batchSize = Math.max(1, options.batchSize ?? defaultScanBatchSize);
  const fileLimit = Math.max(1, options.maxFiles ?? maxScanFiles);
  let files = 0;
  let bytes = 0;
  let truncated = false;
  let processedSinceYield = 0;
  const stack = [root];

  try {
    while (stack.length > 0) {
      const current = stack.pop() ?? root;
      const directory = await fsp.opendir(current);

      for await (const entry of directory) {
        const entryPath = path.join(current, entry.name);

        if (entry.isDirectory()) {
          stack.push(entryPath);
        } else if (entry.isFile()) {
          files += 1;
          bytes += (await fsp.stat(entryPath)).size;
        }

        processedSinceYield += 1;
        if (processedSinceYield >= batchSize) {
          processedSinceYield = 0;
          await yieldToEventLoop();
        }

        if (files >= fileLimit) {
          truncated = true;
          stack.length = 0;
          break;
        }
      }
    }

    return { bytes, files, status: "ready", truncated };
  } catch (error) {
    return {
      bytes,
      error: stringifyError(error),
      files,
      status: "error",
      truncated: false,
    };
  }
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function readJobStats(databasePath: string): JobStats {
  if (!fs.existsSync(databasePath)) {
    return { running: 0, stale: 0, errors: 0 };
  }

  try {
    const database = new DatabaseSync(databasePath, { readOnly: true });
    database.exec("PRAGMA busy_timeout = 2500");
    const staleCutoff = sqliteTimestamp(new Date(Date.now() - 15 * 60 * 1000));
    const running = tableExists(database, "jobs")
      ? readCount(
          database,
          "SELECT COUNT(*) AS count FROM jobs WHERE status = 'running'",
        )
      : 0;
    const stale = tableExists(database, "jobs")
      ? readCount(
          database,
          "SELECT COUNT(*) AS count FROM jobs WHERE status = 'running' " +
            "AND updated_at < ?",
          staleCutoff,
        )
      : 0;
    const errors = tableExists(database, "jobs")
      ? readCount(
          database,
          "SELECT COUNT(*) AS count FROM jobs WHERE status = 'error'",
        )
      : 0;
    const curatorRunning = tableExists(database, "curator_runs")
      ? readCount(
          database,
          "SELECT COUNT(*) AS count FROM curator_runs WHERE status = 'running'",
        )
      : 0;
    const curatorStale = tableExists(database, "curator_runs")
      ? readCount(
          database,
          "SELECT COUNT(*) AS count FROM curator_runs " +
            "WHERE status = 'running' AND completed_at IS NULL AND created_at < ?",
          staleCutoff,
        )
      : 0;
    database.close();
    return {
      running: running + curatorRunning,
      stale: stale + curatorStale,
      errors,
    };
  } catch {
    return { running: 0, stale: 0, errors: 0 };
  }
}

function readCount(
  database: DatabaseSync,
  sql: string,
  ...params: SqlValue[]
): number {
  const row = database.prepare(sql).get(...params) as
    { count?: unknown } | undefined;
  const count = Number(row?.count ?? 0);
  return Number.isFinite(count) ? count : 0;
}

function tableExists(database: DatabaseSync, tableName: string): boolean {
  const row = database
    .prepare(
      "SELECT 1 AS exists_flag FROM sqlite_master " +
        "WHERE type = 'table' AND name = ? LIMIT 1",
    )
    .get(tableName) as { exists_flag?: unknown } | undefined;

  return Boolean(row?.exists_flag);
}

function sqliteTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function statusForCache(
  scan: CacheScanSnapshot,
  issues: RuntimeHealthIssue[],
): RuntimeHealthStatus {
  if (scan.status === "pending") {
    issues.push({
      id: "cache-scan-pending",
      level: "info",
      message: "Cache health scan is running incrementally.",
    });
    return "warn";
  }

  if (scan.status === "error") {
    issues.push({
      id: "cache-scan-failed",
      level: "error",
      message: `Cache health check failed: ${scan.error ?? "unknown error"}`,
    });
    return "error";
  }

  if (scan.truncated) {
    issues.push({
      id: "cache-scan-truncated",
      level: "warn",
      message: "Cache health scan reached the file-count safety limit.",
    });
    return "warn";
  }

  return "ok";
}

function statusForLibrary(
  runtimeRoot: string,
  state: PlayerState,
  issues: RuntimeHealthIssue[],
): RuntimeHealthStatus {
  const databasePath = path.join(runtimeRoot, "library.sqlite3");

  if (!fs.existsSync(databasePath)) {
    issues.push({
      id: "library-database-missing",
      level: "warn",
      message: "Library database is missing; playback waits for library clips.",
    });
    return "warn";
  }

  if (state.controls.libraryStatus.activeSource !== "library") {
    issues.push({
      id: "library-empty",
      level: "warn",
      message: "Ready library assets are unavailable; playlist is empty.",
    });
    return "warn";
  }

  return state.controls.libraryStatus.readyCount > 0 ? "ok" : "warn";
}

function statusForOutput(
  state: PlayerState,
  issues: RuntimeHealthIssue[],
): RuntimeHealthStatus {
  if (state.outputOpen) {
    return "ok";
  }

  issues.push({
    id: "output-window-closed",
    level: "warn",
    message: "Fullscreen output window is closed.",
  });
  return "warn";
}

function statusForLogs(
  rotation: LogRotationResult,
  issues: RuntimeHealthIssue[],
): RuntimeHealthStatus {
  if (rotation.ok) {
    return "ok";
  }

  issues.push({
    id: "log-rotation-failed",
    level: "error",
    message: rotation.message,
  });
  return "error";
}

function statusForRemote(
  remote: RemoteServerStatus | null,
  issues: RuntimeHealthIssue[],
): RuntimeHealthStatus {
  if (remote?.enabled && remote.tokenRequired) {
    return "ok";
  }

  issues.push({
    id: "remote-unavailable",
    level: "warn",
    message: "LAN remote is unavailable or missing token protection.",
  });
  return "warn";
}

function statusForWorker(
  stats: JobStats,
  issues: RuntimeHealthIssue[],
): RuntimeHealthStatus {
  if (stats.stale > 0) {
    issues.push({
      id: "worker-stale-jobs",
      level: "error",
      message: `${stats.stale} worker job(s) appear stale.`,
    });
    return "error";
  }

  if (stats.errors > 0) {
    issues.push({
      id: "worker-error-jobs",
      level: "warn",
      message: `${stats.errors} worker job(s) ended with errors.`,
    });
    return "warn";
  }

  return "ok";
}

function buildWatchdogs(
  checkedAt: string,
  remote: RemoteServerStatus | null,
  jobs: JobStats,
  state: PlayerState,
): RuntimeWatchdog[] {
  return [
    {
      id: "remote-server",
      label: "Remote Server",
      status: remote?.enabled && remote.tokenRequired ? "ok" : "warn",
      lastSeenAt: checkedAt,
      message: remote?.enabled
        ? `${remote.websocketClients} remote client(s) connected.`
        : "Remote server is not listening.",
    },
    {
      id: "worker-jobs",
      label: "Worker Jobs",
      status: jobs.stale > 0 ? "error" : jobs.errors > 0 ? "warn" : "ok",
      lastSeenAt: checkedAt,
      message: `${jobs.running} running, ${jobs.stale} stale, ${jobs.errors} error.`,
    },
    {
      id: "output-window",
      label: "Output Window",
      status: state.outputOpen ? "ok" : "warn",
      lastSeenAt: checkedAt,
      message: state.outputOpen
        ? "Fullscreen output is open."
        : "Output closed.",
    },
  ];
}

function worstStatus(statuses: RuntimeHealthStatus[]): RuntimeHealthStatus {
  if (statuses.includes("error")) return "error";
  if (statuses.includes("warn")) return "warn";
  return "ok";
}

function stringifyError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
