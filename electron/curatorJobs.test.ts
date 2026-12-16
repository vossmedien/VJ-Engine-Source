import { describe, expect, it, vi } from "vitest";
import { CuratorJobs, type CuratorRunRequest } from "./curatorJobs";
import type { WorkerRunResult, WorkerRunner } from "./workerRunner";

describe("CuratorJobs", () => {
  it("passes the completed run and original target to the completion hook", async () => {
    const worker = new SuccessfulCuratorWorker();
    const onCompleted = vi.fn();
    const manager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-test",
      worker: worker as unknown as WorkerRunner,
      onCompleted,
    });
    const request: CuratorRunRequest = {
      providers: ["youtube"],
      style: "techno crowd",
      targetCount: 45,
    };
    const run = manager.start(request);

    await waitFor(() => onCompleted.mock.calls.length === 1);

    expect(manager.get(run.id)?.status).toBe("completed");
    expect(onCompleted).toHaveBeenCalledWith(
      expect.objectContaining({
        id: run.id,
        status: "completed",
      }),
      request,
    );
  });

  it("records a completed no-op without starting a worker", () => {
    const worker = new SuccessfulCuratorWorker();
    const onCompleted = vi.fn();
    const manager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-no-op",
      worker: worker as unknown as WorkerRunner,
      onCompleted,
    });
    const run = manager.completeWithoutWorker(
      {
        providers: ["youtube", "pexels"],
        sourceMetadata: { operation_scope: "set-autopilot" },
        style: "techno crowd",
      },
      "target-already-reached",
    );

    expect(run).toMatchObject({
      operationScope: "set-autopilot",
      providers: ["youtube", "pexels"],
      status: "completed",
      summary: {
        skip_reason: "target-already-reached",
        skipped: true,
      },
    });
    expect(manager.get(run.id)).toEqual(run);
    expect(worker.args).toEqual([]);
    expect(onCompleted).not.toHaveBeenCalled();
  });

  it("passes safe source metadata to the worker", async () => {
    const worker = new SuccessfulCuratorWorker();
    const manager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-test",
      worker: worker as unknown as WorkerRunner,
      onCompleted: vi.fn(),
    });

    manager.start({
      sourceMetadata: {
        track_context: {
          artist: "DJ Test",
          bpm: 132,
          genre: "Techno",
          title: "Track One",
        },
      },
      style: "techno",
    });

    await waitFor(() => worker.args.length > 0);

    const metadataIndex = worker.args.indexOf("--source-metadata-json");
    expect(metadataIndex).toBeGreaterThan(-1);
    expect(JSON.parse(worker.args[metadataIndex + 1] ?? "{}")).toMatchObject({
      track_context: {
        artist: "DJ Test",
        bpm: 132,
        genre: "Techno",
        title: "Track One",
      },
    });
  });

  it("passes a bounded cache quota to every curator worker run", async () => {
    const worker = new SuccessfulCuratorWorker();
    const manager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-test",
      worker: worker as unknown as WorkerRunner,
      onCompleted: vi.fn(),
    });

    manager.start({ cacheQuotaMb: 256, style: "techno" });
    await waitFor(() => worker.args.length > 0);

    const quotaIndex = worker.args.indexOf("--cache-quota-mb");
    expect(quotaIndex).toBeGreaterThan(-1);
    expect(worker.args[quotaIndex + 1]).toBe("256");

    const clampedWorker = new SuccessfulCuratorWorker();
    const clampedManager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-test-clamped",
      worker: clampedWorker as unknown as WorkerRunner,
      onCompleted: vi.fn(),
    });
    clampedManager.start({ cacheQuotaMb: 50_000, style: "techno" });
    await waitFor(() => clampedWorker.args.length > 0);

    const clampedIndex = clampedWorker.args.indexOf("--cache-quota-mb");
    expect(clampedWorker.args[clampedIndex + 1]).toBe("8192");
  });

  it("keeps the worker watchdog behind the requested curator timeout", async () => {
    const worker = new SuccessfulCuratorWorker();
    const manager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-timeout-test",
      worker: worker as unknown as WorkerRunner,
      onCompleted: vi.fn(),
    });

    manager.start({ style: "techno", timeoutSeconds: 1200 });
    await waitFor(() => worker.args.length > 0);

    expect(worker.timeoutMs).toBe(1_205_000);
    expect(manager.list()[0]?.workerTimeoutMs).toBe(1_200_000);
  });

  it("bounds completed history without hiding active runs", async () => {
    const completedManager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-history-completed",
      worker: new SuccessfulCuratorWorker() as unknown as WorkerRunner,
      onCompleted: vi.fn(),
    });

    for (let index = 0; index < 6; index += 1) {
      completedManager.start({ style: `completed-${index}` });
    }

    await waitFor(() =>
      completedManager.list().every((run) => run.status === "completed"),
    );
    expect(completedManager.list(3)).toHaveLength(3);

    const activeManager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-history-active",
      worker: new PendingCuratorWorker() as unknown as WorkerRunner,
      onCompleted: vi.fn(),
    });

    for (let index = 0; index < 4; index += 1) {
      activeManager.start({ style: `active-${index}` });
    }

    expect(activeManager.list(2)).toHaveLength(4);
    expect(activeManager.list(2).every((run) => run.status === "running")).toBe(
      true,
    );
  });

  it("keeps comma-separated style profiles for continuation queries", async () => {
    const worker = new SuccessfulCuratorWorker();
    const manager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-test",
      worker: worker as unknown as WorkerRunner,
      onCompleted: vi.fn(),
    });

    manager.start({
      style: "open real dance floor footage,dancer,footage,crowd,night",
    });

    await waitFor(() => worker.args.length > 0);

    const styleIndex = worker.args.indexOf("--style");
    expect(worker.args[styleIndex + 1]).toBe(
      "open real dance floor footage,dancer,footage,crowd,night",
    );
  });

  it("exposes set autopilot continuation metadata on run status", () => {
    const worker = new PendingCuratorWorker();
    const manager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-test",
      worker: worker as unknown as WorkerRunner,
      onCompleted: vi.fn(),
    });

    const run = manager.start({
      sourceMetadata: {
        autopilot_batch_target_count: 8,
        autopilot_continuation_attempt: 2,
        autopilot_current_duration_seconds: 96,
        autopilot_max_continuation_attempts: 3,
        autopilot_missing_duration_seconds: 7104,
        operation_scope: "set-autopilot-continuation",
        operation_title: "Autopilot continuation",
        parent_curator_run_id: "curator_parent",
      },
      style: "techno",
    });

    expect(run).toMatchObject({
      operationAttempt: 2,
      operationBatchTargetCount: 8,
      operationCurrentDurationSeconds: 96,
      operationMaxAttempts: 3,
      operationMissingDurationSeconds: 7104,
      operationParentId: "curator_parent",
      operationScope: "set-autopilot-continuation",
      operationTitle: "Autopilot continuation",
    });
  });

  it("exposes initial set autopilot metadata on run status", () => {
    const worker = new PendingCuratorWorker();
    const manager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-test",
      worker: worker as unknown as WorkerRunner,
      onCompleted: vi.fn(),
    });

    const run = manager.start({
      sourceMetadata: {
        autopilot_batch_target_count: 2,
        autopilot_current_duration_seconds: 7121,
        autopilot_missing_duration_seconds: 79,
        operation_scope: "set-autopilot",
        operation_title: "Set autopilot",
      },
      style: "techno",
    });

    expect(run).toMatchObject({
      operationBatchTargetCount: 2,
      operationCurrentDurationSeconds: 7121,
      operationMissingDurationSeconds: 79,
      operationScope: "set-autopilot",
      operationTitle: "Set autopilot",
    });
  });

  it("cancels an active worker run without calling the completion hook", () => {
    const worker = new PendingCuratorWorker();
    const onCompleted = vi.fn();
    const manager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-test",
      worker: worker as unknown as WorkerRunner,
      onCompleted,
    });
    const run = manager.start({ providers: ["youtube"], style: "techno" });

    const cancelled = manager.cancel(run.id);

    expect(cancelled?.status).toBe("cancelled");
    expect(worker.cancelSpy).toHaveBeenCalledOnce();
    expect(manager.get(run.id)?.status).toBe("cancelled");
    expect(onCompleted).not.toHaveBeenCalled();
  });

  it("marks a stuck worker run as timed out", async () => {
    vi.useFakeTimers();

    try {
      const worker = new PendingCuratorWorker();
      const manager = new CuratorJobs({
        dataDir: "/tmp/vj-curator-test",
        worker: worker as unknown as WorkerRunner,
        onCompleted: vi.fn(),
        timeoutMs: 25,
      });
      const run = manager.start({ providers: ["youtube"], style: "techno" });

      await vi.advanceTimersByTimeAsync(25);

      expect(worker.cancelSpy).toHaveBeenCalledOnce();
      expect(manager.get(run.id)).toMatchObject({
        status: "error",
        error: "curator_job_timeout",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a silent worker termination diagnosable", async () => {
    const worker = new FailedCuratorWorker({
      code: null,
      signal: "SIGKILL",
      stderr: "",
      stdout: "",
    });
    const manager = new CuratorJobs({
      dataDir: "/tmp/vj-curator-signal-test",
      worker: worker as unknown as WorkerRunner,
      onCompleted: vi.fn(),
    });
    const run = manager.start({ providers: ["pexels"], style: "techno" });

    await waitFor(() => manager.get(run.id)?.status === "error");

    expect(manager.get(run.id)).toMatchObject({
      error: "Worker command exited with signal SIGKILL.",
      workerExitCode: null,
      workerExitSignal: "SIGKILL",
      workerTimeoutMs: 180_000,
    });
  });
});

class SuccessfulCuratorWorker {
  readonly args: string[] = [];
  timeoutMs: number | undefined;

  runCancellable(
    args: string[],
    timeoutMs?: number,
  ): {
    cancel: () => void;
    promise: Promise<WorkerRunResult>;
  } {
    this.args.splice(0, this.args.length, ...args);
    this.timeoutMs = timeoutMs;

    return {
      cancel: vi.fn(),
      promise: Promise.resolve({
        code: 0,
        stderr: "",
        stdout: JSON.stringify({ downloaded: 0, ready: 19 }),
      }),
    };
  }
}

class PendingCuratorWorker {
  readonly cancelSpy = vi.fn();

  runCancellable(): { cancel: () => void; promise: Promise<WorkerRunResult> } {
    return {
      cancel: this.cancelSpy,
      promise: new Promise(() => undefined),
    };
  }
}

class FailedCuratorWorker {
  constructor(private readonly result: WorkerRunResult) {}

  runCancellable(): { cancel: () => void; promise: Promise<WorkerRunResult> } {
    return {
      cancel: vi.fn(),
      promise: Promise.resolve(this.result),
    };
  }
}

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 1000;

  while (Date.now() < deadline) {
    if (condition()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  throw new Error("Timed out waiting for condition.");
}
