import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  readLiveSmokeCapacity,
  readCpuSnapshot,
  readRuntimeCpuCapacity,
} from "./live-smoke-capacity.mjs";
import { processTreeSnapshot } from "./process-guard.mjs";

const execFileAsync = promisify(execFile);
const defaultAppPath = "/Applications/VJ Engine.app";
const defaultReportPath =
  "outputs/performance/installed-app-process-baseline.report.json";

export function summarizeInstalledAppProcessSamples(samples) {
  if (!Array.isArray(samples) || samples.length < 2) {
    throw new Error("installed_app_process_metrics_need_two_samples");
  }

  const cpuPercent = samples.map((sample) => finite(sample.cpuPercent));
  const rssMb = samples.map((sample) => finite(sample.rssMb));
  const elapsedMinutes =
    (samples.at(-1).elapsedMs - samples[0].elapsedMs) / 60_000;

  return {
    cpuPercent: distribution(cpuPercent),
    processCount: distribution(
      samples.map((sample) => finite(sample.processCount)),
    ),
    rssMb: {
      ...distribution(rssMb),
      growthMb: round(rssMb.at(-1) - rssMb[0]),
      growthMbPerMinute:
        elapsedMinutes > 0
          ? round((rssMb.at(-1) - rssMb[0]) / elapsedMinutes)
          : null,
    },
  };
}

export function evaluateInstalledAppSampleCapacity(samples) {
  const cpu = samples.map((sample) => finite(sample.hostCpuPercent));
  const foreignBusySampleCount = samples.filter(
    (sample) => sample.foreignBusy === true,
  ).length;
  return {
    policy: "aggregate-cpu-v1",
    foreignBusySampleCount,
    limit: 80,
    maxCpuPercent: round(Math.max(...cpu)),
    passed:
      cpu.length > 0 &&
      foreignBusySampleCount === 0 &&
      samples.every(
        (sample) =>
          typeof sample.foreignBusy === "boolean" &&
          sample.hostCpuPercent >= 0 &&
          sample.hostCpuPercent <= 100,
      ),
    sampleCount: cpu.length,
  };
}

export function evaluateInstalledAppIdleCpu(summary, maxAverageCpuPercent = 3) {
  const averageCpuPercent = requiredNumber(summary?.cpuPercent?.average);
  const normalizedLimit = requiredNumber(maxAverageCpuPercent);
  const inputsValid =
    Number.isFinite(averageCpuPercent) &&
    averageCpuPercent >= 0 &&
    Number.isFinite(normalizedLimit) &&
    normalizedLimit > 0;
  return {
    averageCpuPercent: Number.isFinite(averageCpuPercent)
      ? averageCpuPercent
      : null,
    maxAverageCpuPercent: Number.isFinite(normalizedLimit)
      ? normalizedLimit
      : null,
    passed: inputsValid && averageCpuPercent <= normalizedLimit,
  };
}

export async function captureInstalledAppProcessMetrics({
  appPath = defaultAppPath,
  durationSeconds = 60,
  maxAverageCpuPercent = 3,
  now = () => new Date(),
  reportPath = defaultReportPath,
  requireIdleCpu = false,
  sampleMs = 2_000,
} = {}) {
  const executablePath = path.join(appPath, "Contents", "MacOS", "VJ Engine");
  const pid = await findExactExecutablePid(executablePath);
  const capacityEnvironment = {
    ...process.env,
    VJ_ENGINE_ALLOW_BUSY_LIVE_SMOKE: "0",
  };
  const hostCapacityStart = readLiveSmokeCapacity(capacityEnvironment);
  const startedAt = now();
  let previousHostCpu = readCpuSnapshot();
  const targetSamples = Math.max(
    2,
    Math.floor((durationSeconds * 1_000) / sampleMs) + 1,
  );
  const samples = [];
  const logicalCpuCount = Math.max(1, os.cpus().length);

  for (let index = 0; index < targetSamples; index += 1) {
    const snapshot = await processTreeSnapshot(pid);
    if (!snapshot) {
      throw new Error(`installed_app_process_disappeared: pid=${pid}`);
    }
    const hostLoad1 = os.loadavg()[0];
    const { capacity, snapshot: hostSnapshot } = readRuntimeCpuCapacity(
      previousHostCpu,
      snapshot.cpuPercent,
      snapshot.processes.map((row) => row.pid),
    );
    previousHostCpu = hostSnapshot;
    samples.push({
      at: now().toISOString(),
      cpuPercent: round(snapshot.cpuPercent),
      elapsedMs: Date.now() - startedAt.getTime(),
      hostLoad1: round(hostLoad1),
      hostLoadPerCpu: round(hostLoad1 / logicalCpuCount),
      hostCpuPercent: capacity.cpuPercent,
      foreignBusy: capacity.foreignBusy,
      foreignCpuPercent: capacity.foreignCpuPercent,
      foreignProcesses: capacity.foreignProcesses,
      processCount: snapshot.processes.length,
      processKinds: countKinds(snapshot.processes),
      rssMb: round(snapshot.rssKb / 1_024),
    });
    if (index + 1 < targetSamples) await delay(sampleMs);
  }

  const hostCapacityEnd = readLiveSmokeCapacity(capacityEnvironment);
  const metadata = await readBundleMetadata(appPath);
  const runtimeCapacity = evaluateInstalledAppSampleCapacity(samples);
  const hostCapacityValid =
    !hostCapacityStart.busy && !hostCapacityEnd.busy && runtimeCapacity.passed;
  const summary = summarizeInstalledAppProcessSamples(samples);
  const idleCpu = evaluateInstalledAppIdleCpu(summary, maxAverageCpuPercent);
  const report = {
    ok: hostCapacityValid && (!requireIdleCpu || idleCpu.passed),
    appPath,
    capturedAt: now().toISOString(),
    comparability: {
      classification: "coarse-installed-process-tree-only",
      hostCapacityValid,
      limitations: [
        "This sampler measures only the installed Electron process tree in its visible idle state.",
        "VJ Engine 0.1.0 does not expose the 0.2.0 transport, React commit, command ACK, event-loop, playback or native frame counters.",
        "Do not treat this report as an apples-to-apples playback or long-soak gate.",
      ],
    },
    durationSeconds: round(
      (samples.at(-1).elapsedMs - samples[0].elapsedMs) / 1_000,
    ),
    executablePath,
    hostCapacityEnd,
    hostCapacityStart,
    idleCpu,
    runtimeCapacity,
    metadata,
    pid,
    requireIdleCpu: Boolean(requireIdleCpu),
    sampleMs,
    samples,
    summary,
  };

  const absoluteReportPath = path.resolve(reportPath);
  await fs.mkdir(path.dirname(absoluteReportPath), { recursive: true });
  await fs.writeFile(
    absoluteReportPath,
    `${JSON.stringify(report, null, 2)}\n`,
    { mode: 0o600 },
  );
  return { report, reportPath: absoluteReportPath };
}

function distribution(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return {
    average: round(
      sorted.reduce((total, value) => total + value, 0) / sorted.length,
    ),
    max: round(sorted.at(-1)),
    min: round(sorted[0]),
    p95: round(
      sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)],
    ),
  };
}

function finite(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    throw new Error("installed_app_process_metrics_non_finite_sample");
  }
  return numeric;
}

function requiredNumber(value) {
  return value === null || value === undefined || value === ""
    ? Number.NaN
    : Number(value);
}

function countKinds(processes) {
  return Object.fromEntries(
    [...processes]
      .map((process) => process.kind)
      .sort()
      .reduce((counts, kind) => {
        counts.set(kind, (counts.get(kind) ?? 0) + 1);
        return counts;
      }, new Map()),
  );
}

async function findExactExecutablePid(executablePath) {
  const { stdout } = await execFileAsync("ps", ["-axo", "pid=,command="], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  const matches = stdout
    .split("\n")
    .map((line) => line.match(/^\s*(\d+)\s+(.*)$/u))
    .filter(Boolean)
    .filter((match) => match[2] === executablePath)
    .map((match) => Number(match[1]));
  if (matches.length !== 1) {
    throw new Error(
      `installed_app_process_expected_one_root: executable=${executablePath} count=${matches.length}`,
    );
  }
  return matches[0];
}

async function readBundleMetadata(appPath) {
  const infoPlist = path.join(appPath, "Contents", "Info.plist");
  const [bundleId, buildVersion, shortVersion] = await Promise.all([
    plistValue(infoPlist, "CFBundleIdentifier"),
    plistValue(infoPlist, "CFBundleVersion"),
    plistValue(infoPlist, "CFBundleShortVersionString"),
  ]);
  return { buildVersion, bundleId, shortVersion };
}

async function plistValue(infoPlist, key) {
  const { stdout } = await execFileAsync(
    "plutil",
    ["-extract", key, "raw", "-o", "-", infoPlist],
    { encoding: "utf8" },
  );
  return stdout.trim();
}

function round(value) {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function numberArgument(name, fallback) {
  const index = process.argv.indexOf(name);
  const value = Number(index >= 0 ? process.argv[index + 1] : fallback);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function stringArgument(name, fallback) {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1]?.trim() : "";
  return value || fallback;
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const { report, reportPath } = await captureInstalledAppProcessMetrics({
    appPath: stringArgument("--app-path", defaultAppPath),
    durationSeconds: numberArgument("--duration-seconds", 60),
    maxAverageCpuPercent: numberArgument("--max-average-cpu-percent", 3),
    reportPath: stringArgument("--report-json", defaultReportPath),
    requireIdleCpu: process.argv.includes("--require-idle-cpu"),
    sampleMs: numberArgument("--sample-ms", 2_000),
  });
  console.log(
    JSON.stringify(
      {
        comparability: report.comparability,
        idleCpu: report.idleCpu,
        metadata: report.metadata,
        ok: report.ok,
        reportPath,
        summary: report.summary,
      },
      null,
      2,
    ),
  );
  if (!report.ok) process.exitCode = 1;
}
