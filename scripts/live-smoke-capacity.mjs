import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { processTreeSnapshot } from "./process-guard.mjs";

export const liveSmokeCapacityPolicy = "aggregate-cpu-v1";
const CPU_LIMIT = 80;

export function evaluateLiveSmokeCapacity({
  cpuCount,
  cpuPercent,
  load1 = 0,
  sampleCount = 3,
  overridden = false,
}) {
  if (
    !Number.isInteger(cpuCount) ||
    cpuCount < 1 ||
    !Number.isFinite(cpuPercent) ||
    cpuPercent < 0 ||
    cpuPercent > 100 ||
    !Number.isInteger(sampleCount) ||
    sampleCount < 1
  ) {
    throw new Error("live_smoke_invalid_cpu_measurement");
  }
  const busy = cpuPercent >= CPU_LIMIT;

  return {
    busy,
    policy: liveSmokeCapacityPolicy,
    cpuCount,
    cpuPercent,
    limit: CPU_LIMIT,
    load1: round(load1),
    sampleCount,
    ok: !busy || overridden,
    overridden: Boolean(overridden),
  };
}

export function readLiveSmokeCapacity(env = process.env, snapshot = null) {
  const cpuSamples = snapshot?.cpuSamples ?? measureAdmissionCpu();
  if (
    cpuSamples.length !== 3 ||
    cpuSamples.some(
      (value) => !Number.isFinite(value) || value < 0 || value > 100,
    )
  ) {
    throw new Error("live_smoke_invalid_cpu_measurement");
  }
  return evaluateLiveSmokeCapacity({
    cpuCount: snapshot?.cpuCount ?? os.cpus().length,
    cpuPercent: cpuSamples.reduce((sum, value) => sum + value, 0) / 3,
    load1: snapshot?.load1 ?? os.loadavg()[0],
    overridden: env.VJ_ENGINE_ALLOW_BUSY_LIVE_SMOKE === "1",
  });
}

export function parseAdmissionCpu(output) {
  const lines = String(output)
    .split(/\r?\n/u)
    .filter((line) => line.includes("CPU usage:"));
  if (lines.length !== 4) throw new Error("live_smoke_invalid_cpu_measurement");
  return lines.slice(1).map((line) => {
    const match = line.match(/ ([0-9]+(?:\.[0-9]+)?)% idle\s*$/u);
    const idle = match ? Number(match[1]) : Number.NaN;
    if (!Number.isFinite(idle) || idle < 0 || idle > 100) {
      throw new Error("live_smoke_invalid_cpu_measurement");
    }
    return 100 - idle;
  });
}

export function readCpuSnapshot() {
  const cpus = os.cpus();
  return {
    cpuCount: cpus.length,
    idle: cpus.reduce((sum, cpu) => sum + cpu.times.idle, 0),
    total: cpus.reduce(
      (sum, cpu) =>
        sum +
        Object.values(cpu.times).reduce(
          (subtotal, value) => subtotal + value,
          0,
        ),
      0,
    ),
  };
}

export function cpuPercentBetween(previous, current) {
  const total = current.total - previous.total;
  const idle = current.idle - previous.idle;
  if (
    current.cpuCount < 1 ||
    current.cpuCount !== previous.cpuCount ||
    !Number.isFinite(total) ||
    total <= 0 ||
    !Number.isFinite(idle) ||
    idle < 0 ||
    idle > total
  ) {
    throw new Error("live_smoke_invalid_cpu_measurement");
  }
  return 100 * (1 - idle / total);
}

export function evaluateRuntimeCpuCapacity({
  cpuCount,
  cpuPercent,
  ownProcessCpuPercent,
}) {
  if (!Number.isFinite(ownProcessCpuPercent) || ownProcessCpuPercent < 0) {
    throw new Error("live_smoke_invalid_process_cpu_measurement");
  }
  const capacity = evaluateLiveSmokeCapacity({
    cpuCount,
    cpuPercent,
    sampleCount: 1,
  });
  const ownCpuPercent = Math.min(100, ownProcessCpuPercent / cpuCount);
  return {
    ...capacity,
    ownCpuPercent,
    foreignCpuPercent: Math.max(0, cpuPercent - ownCpuPercent),
    // ps supplies process averages: conservatively reject saturation which the task alone
    // cannot explain. Interval-aligned PID CPU counters can refine this attribution later.
    foreignBusy: capacity.busy && ownCpuPercent < CPU_LIMIT,
  };
}

export function readRuntimeCpuCapacity(
  previous,
  ownProcessCpuPercent,
  ownPids = [],
) {
  const snapshot = readCpuSnapshot();
  const capacity = evaluateRuntimeCpuCapacity({
    cpuCount: snapshot.cpuCount,
    cpuPercent: cpuPercentBetween(previous, snapshot),
    ownProcessCpuPercent,
  });
  capacity.load1 = round(os.loadavg()[0]);
  if (capacity.foreignBusy) {
    const owned = new Set([process.pid, ...ownPids]);
    const table = execFileSync("ps", ["-axo", "pid=,ppid=,pcpu=,comm="], {
      encoding: "utf8",
      timeout: 5_000,
      env: { ...process.env, LC_ALL: "C" },
    });
    capacity.foreignProcesses = table
      .split("\n")
      .map((line) => {
        const match = line.match(/^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/u);
        return (
          match && {
            pid: Number(match[1]),
            ppid: Number(match[2]),
            cpuPercent: Number(match[3]),
            executable: match[4],
          }
        );
      })
      .filter((row) => row && !owned.has(row.pid))
      .sort((a, b) => b.cpuPercent - a.cpuPercent)
      .slice(0, 8);
  }
  return { capacity, snapshot };
}

function measureAdmissionCpu() {
  if (process.platform === "darwin") {
    return parseAdmissionCpu(
      execFileSync("/usr/bin/top", ["-l", "4", "-s", "1", "-n", "0"], {
        encoding: "utf8",
        timeout: 10_000,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, LC_ALL: "C" },
      }),
    );
  }
  let previous = readCpuSnapshot();
  return Array.from({ length: 3 }, () => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_000);
    const current = readCpuSnapshot();
    const percent = cpuPercentBetween(previous, current);
    previous = current;
    return percent;
  });
}

export function monitorRuntimeCpu(rootPid = process.pid) {
  let previous = readCpuSnapshot();
  let pending = null;
  let result = null;
  let error = null;
  const samples = [];
  async function sample() {
    const own = await processTreeSnapshot(rootPid);
    if (!own) throw new Error("live_smoke_missing_process_cpu_measurement");
    const measured = readRuntimeCpuCapacity(
      previous,
      own.cpuPercent,
      own.processes.map((row) => row.pid),
    );
    previous = measured.snapshot;
    samples.push({ atMs: Date.now(), ...measured.capacity });
  }
  const timer = setInterval(() => {
    if (pending) return;
    pending = sample()
      .catch((failure) => {
        error = failure.message;
      })
      .finally(() => {
        pending = null;
      });
  }, 2_000);
  return {
    finish() {
      result ??= (async () => {
        clearInterval(timer);
        await pending;
        const foreignBusySampleCount = samples.filter(
          (row) => row.foreignBusy,
        ).length;
        return {
          policy: liveSmokeCapacityPolicy,
          limit: CPU_LIMIT,
          ok: !error && samples.length > 0 && foreignBusySampleCount === 0,
          error,
          sampleCount: samples.length,
          foreignBusySampleCount,
          maxCpuPercent: samples.length
            ? Math.max(...samples.map((row) => row.cpuPercent))
            : null,
          samples,
        };
      })();
      return result;
    },
  };
}

export function assertLiveSmokeCapacity(env = process.env, snapshot = null) {
  rejectGateOverride(env);
  const capacity = readLiveSmokeCapacity(env, snapshot);
  if (!capacity.ok) {
    throw busyError(capacity);
  }
  return capacity;
}

export async function waitForLiveSmokeCapacity({
  env = process.env,
  pollMs = 5_000,
  timeoutMs = 180_000,
} = {}) {
  rejectGateOverride(env);
  const deadline = Date.now() + timeoutMs;
  let capacity = readLiveSmokeCapacity(env);
  while (!capacity.ok && Date.now() < deadline) {
    await delay(Math.min(pollMs, Math.max(0, deadline - Date.now())));
    capacity = readLiveSmokeCapacity(env);
  }
  if (!capacity.ok) throw busyError(capacity);
  return capacity;
}

function rejectGateOverride(env) {
  if (env.VJ_ENGINE_ALLOW_BUSY_LIVE_SMOKE === "1") {
    throw new Error("live_smoke_capacity_override_not_accepted");
  }
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function busyError(capacity) {
  const error = new Error(
    `live_smoke_system_busy: aggregate CPU=${capacity.cpuPercent}% reaches admission limit=${capacity.limit}% on ${capacity.cpuCount} logical CPUs`,
  );
  error.code = "live_smoke_system_busy";
  error.capacity = capacity;
  return error;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    const wait = process.argv.includes("--wait");
    const timeoutMs = integerArgument("--timeout-ms", 180_000);
    const capacity = wait
      ? await waitForLiveSmokeCapacity({ timeoutMs })
      : assertLiveSmokeCapacity();
    console.log(JSON.stringify(capacity, null, 2));
  } catch (error) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          code: error?.code ?? "live_smoke_capacity_error",
          error: error instanceof Error ? error.message : String(error),
          capacity: error?.capacity ?? null,
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
  }
}

function integerArgument(name, fallback) {
  const index = process.argv.indexOf(name);
  const value = Number(index >= 0 ? process.argv[index + 1] : fallback);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}
