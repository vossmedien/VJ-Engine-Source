import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());
const reconcileMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", () => ({
  default: { spawn: spawnMock },
  spawn: spawnMock,
}));

vi.mock("./workerJobReconciliation", () => ({
  reconcileStaleWorkerJobs: reconcileMock,
}));

import { WorkerRunner } from "./workerRunner";

describe("WorkerRunner", () => {
  afterEach(() => {
    spawnMock.mockReset();
    reconcileMock.mockReset();
    vi.restoreAllMocks();
  });

  it("signals active worker process groups during shutdown", async () => {
    const child = fakeChildProcess(4321);
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    spawnMock.mockReturnValue(child);

    const runner = new WorkerRunner({
      dataDir: "/tmp/vj-worker-runner-test",
      projectRoot: "/tmp/vj-project",
    });
    const handle = runner.runCancellable(["curator", "run"], 60_000);

    runner.shutdown("SIGTERM");

    expect(killSpy).toHaveBeenCalledWith(-4321, "SIGTERM");

    child.emit("close", 0);
    await expect(handle.promise).resolves.toMatchObject({
      code: 0,
      signal: null,
    });
    killSpy.mockClear();

    runner.shutdown("SIGKILL");

    expect(killSpy).not.toHaveBeenCalled();
  });

  it("returns the signal for an externally terminated worker", async () => {
    const child = fakeChildProcess(2468);
    spawnMock.mockReturnValue(child);
    const runner = new WorkerRunner({
      dataDir: "/tmp/vj-worker-signal-test",
      projectRoot: "/tmp/vj-project",
    });
    const handle = runner.runCancellable(["curator", "run"], 60_000);

    child.emit("close", null, "SIGKILL");

    await expect(handle.promise).resolves.toMatchObject({
      code: null,
      signal: "SIGKILL",
    });
  });

  it("escalates cancellation after the parent closes", async () => {
    vi.useFakeTimers();

    try {
      const child = fakeChildProcess(7654);
      const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
      spawnMock.mockReturnValue(child);
      const runner = new WorkerRunner({
        dataDir: "/tmp/vj-worker-cancel-test",
        projectRoot: "/tmp/vj-project",
      });
      const handle = runner.runCancellable(["curator", "run"], 60_000);

      handle.cancel();
      expect(killSpy).toHaveBeenCalledWith(-7654, "SIGTERM");
      child.emit("close", null, "SIGTERM");
      await expect(handle.promise).rejects.toThrow("Worker command cancelled");

      await vi.advanceTimersByTimeAsync(1500);
      expect(killSpy).toHaveBeenCalledWith(-7654, "SIGKILL");
    } finally {
      vi.useRealTimers();
    }
  });

  it("escalates a timed-out worker before removing it from tracking", async () => {
    vi.useFakeTimers();

    try {
      const child = fakeChildProcess(9876);
      const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
      spawnMock.mockReturnValue(child);
      const runner = new WorkerRunner({
        dataDir: "/tmp/vj-worker-timeout-test",
        projectRoot: "/tmp/vj-project",
      });
      const handle = runner.runCancellable(["curator", "run"], 25);

      await vi.advanceTimersByTimeAsync(25);
      expect(killSpy).toHaveBeenCalledWith(-9876, "SIGTERM");

      await vi.advanceTimersByTimeAsync(1500);
      expect(killSpy).toHaveBeenCalledWith(-9876, "SIGKILL");

      child.emit("close", null);
      await expect(handle.promise).rejects.toThrow("Worker command timed out");
      killSpy.mockClear();
      runner.shutdown("SIGTERM");
      expect(killSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

function fakeChildProcess(pid: number): EventEmitter & {
  kill: ReturnType<typeof vi.fn>;
  pid: number;
  stderr: EventEmitter;
  stdout: EventEmitter;
} {
  const child = new EventEmitter() as EventEmitter & {
    kill: ReturnType<typeof vi.fn>;
    pid: number;
    stderr: EventEmitter;
    stdout: EventEmitter;
  };
  child.kill = vi.fn();
  child.pid = pid;
  child.stderr = new EventEmitter();
  child.stdout = new EventEmitter();
  return child;
}
