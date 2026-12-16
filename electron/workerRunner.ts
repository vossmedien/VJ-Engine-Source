import { spawn } from "node:child_process";
import path from "node:path";
import { workerFailureMessage } from "./workerFailure";
import { reconcileStaleWorkerJobs } from "./workerJobReconciliation";

export type WorkerRunResult = {
  code: number | null;
  signal?: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
};

export type WorkerRunHandle = {
  cancel: () => void;
  promise: Promise<WorkerRunResult>;
};

export type WorkerRunnerOptions = {
  projectRoot: string;
  dataDir: string;
};

const MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const activeWorkerRunners = new Set<WorkerRunner>();
let exitHandlersInstalled = false;

export class WorkerRunner {
  private readonly options: WorkerRunnerOptions;
  private readonly activeChildren = new Set<ReturnType<typeof spawn>>();

  constructor(options: WorkerRunnerOptions) {
    this.options = options;
    activeWorkerRunners.add(this);
    installWorkerExitHandlers();
    reconcileStaleWorkerJobs(options.dataDir);
  }

  run(args: string[], timeoutMs = 10 * 60 * 1000): Promise<WorkerRunResult> {
    return this.runCancellable(args, timeoutMs).promise;
  }

  runCancellable(args: string[], timeoutMs = 10 * 60 * 1000): WorkerRunHandle {
    let cancelled = false;
    let settled = false;
    let timedOut = false;
    let killTimer: NodeJS.Timeout | null = null;

    const child = spawn(
      "bash",
      ["scripts/run-python.sh", "-m", "vj_engine", ...args],
      {
        cwd: this.options.projectRoot,
        detached: process.platform !== "win32",
        env: {
          ...process.env,
          PYTHONPATH: path.join(this.options.projectRoot, "worker"),
          VJ_ENGINE_DATA_DIR: this.options.dataDir,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const activeChildren = this.activeChildren;
    activeChildren.add(child);
    const terminateWithEscalation = (): void => {
      if (settled || killTimer) {
        return;
      }

      killTimer = setTimeout(() => {
        signalChildProcess(child, "SIGKILL");
        killTimer = null;
      }, 1500);
      signalChildProcess(child, "SIGTERM");
    };
    const promise = new Promise<WorkerRunResult>((resolve, reject) => {
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      const timer = setTimeout(() => {
        timedOut = true;
        terminateWithEscalation();
      }, timeoutMs);

      child.stdout.on("data", (chunk: Buffer) => {
        stdoutBytes += chunk.length;

        if (stdoutBytes <= MAX_BUFFER_BYTES) {
          stdout.push(chunk);
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderrBytes += chunk.length;

        if (stderrBytes <= MAX_BUFFER_BYTES) {
          stderr.push(chunk);
        }
      });
      child.on("error", (error) => {
        finish(() => reject(error));
      });
      child.on("close", (code, signal) => {
        finish(() => {
          if (timedOut) {
            reject(new Error("Worker command timed out."));
            return;
          }

          if (cancelled) {
            reject(new Error("Worker command cancelled."));
            return;
          }

          resolve({
            code,
            signal: signal ?? null,
            stdout: Buffer.concat(stdout).toString("utf8"),
            stderr: Buffer.concat(stderr).toString("utf8"),
          });
        });
      });

      function finish(callback: () => void): void {
        if (settled) {
          return;
        }

        settled = true;
        activeChildren.delete(child);
        clearTimeout(timer);

        if (killTimer && !cancelled && !timedOut) {
          clearTimeout(killTimer);
          killTimer = null;
        }

        callback();
      }
    });

    return {
      promise,
      cancel: () => {
        if (settled || cancelled) {
          return;
        }

        cancelled = true;
        terminateWithEscalation();
      },
    };
  }

  async runJson<T>(args: string[], timeoutMs?: number): Promise<T> {
    const result = await this.run(args, timeoutMs);

    if (result.code !== 0) {
      throw new Error(workerFailureMessage(result));
    }

    try {
      return JSON.parse(result.stdout) as T;
    } catch {
      throw new Error("Worker did not return valid JSON.");
    }
  }

  shutdown(signal: NodeJS.Signals = "SIGTERM"): void {
    for (const child of this.activeChildren) {
      signalChildProcess(child, signal);
    }
  }
}

function installWorkerExitHandlers(): void {
  if (exitHandlersInstalled) {
    return;
  }

  exitHandlersInstalled = true;
  process.once("SIGTERM", () => terminateWorkerRunners("SIGTERM"));
  process.once("SIGINT", () => terminateWorkerRunners("SIGINT"));
  process.on("exit", () => shutdownWorkerRunners("SIGTERM"));
}

function terminateWorkerRunners(signal: NodeJS.Signals): void {
  shutdownWorkerRunners(signal);
  process.exit(signal === "SIGINT" ? 130 : 143);
}

function shutdownWorkerRunners(signal: NodeJS.Signals): void {
  for (const runner of activeWorkerRunners) {
    runner.shutdown(signal);
  }
}

function signalChildProcess(
  child: ReturnType<typeof spawn>,
  signal: NodeJS.Signals,
): void {
  if (process.platform !== "win32" && child.pid) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Fall back to the direct child below if the process group is already gone.
    }
  }

  child.kill(signal);
}
