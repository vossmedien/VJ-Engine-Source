import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import { killProcessTree, processTreeSnapshot } from "./process-guard.mjs";

export function createTailBuffer() {
  let value = "";

  return {
    push(chunk) {
      value = `${value}${chunk.toString()}`.slice(-8000);
    },
    value() {
      return value;
    },
  };
}

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function writePrivateFile(filePath, data) {
  await fs.writeFile(filePath, data, { mode: 0o600 });
  await fs.chmod(filePath, 0o600);
}

export async function writePrivateJsonFile(filePath, value) {
  await writePrivateFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export function providerStepMadeCoverageProgress(stepReport) {
  const before = Number(stepReport?.coverageBeforeSeconds);
  const after = Number(stepReport?.coverageAfterSeconds);

  return (
    Number.isFinite(before) && Number.isFinite(after) && after > before + 0.01
  );
}

export function nextNetworkStepTargetDuration({
  coverageBeforeSeconds,
  secondsPerProvider,
  targetDurationSeconds,
}) {
  const coverage = Math.max(0, Number(coverageBeforeSeconds) || 0);
  const stepSeconds = Math.max(0, Number(secondsPerProvider) || 0);
  const overallTarget = Math.max(0, Number(targetDurationSeconds) || 0);
  const stepTarget = coverage + stepSeconds;

  return overallTarget > 0 ? Math.min(overallTarget, stepTarget) : stepTarget;
}

export function shouldDemoteExhaustedProvider({
  activeProviderIds,
  provenProviderIds,
  stepReport,
}) {
  return Boolean(
    activeProviderIds.length > 1 &&
    provenProviderIds.has(stepReport.providerId) &&
    stepReport.noYield === true &&
    !providerStepMadeCoverageProgress(stepReport),
  );
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 10_000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  if (typeof timeout === "object" && "unref" in timeout) {
    timeout.unref();
  }

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export function randomSuffix() {
  return Math.random().toString(36).slice(2).padEnd(12, "0");
}

export function playlistAssetIds(playlist) {
  return new Set(
    playlist.map((clip) => clip.assetId ?? clip.id).filter(Boolean),
  );
}

export function duplicateAssetIds(playlist) {
  const seen = new Set();
  const duplicates = new Set();

  for (const clip of playlist) {
    const assetId = clip.assetId ?? clip.id;

    if (!assetId) {
      continue;
    }

    if (seen.has(assetId)) {
      duplicates.add(assetId);
    }
    seen.add(assetId);
  }

  return [...duplicates];
}

export function playlistCoverageSeconds(playlist, playerState) {
  const maxClipLoops = Number(playerState?.visual?.settings?.maxClipLoops);
  const loops =
    Number.isFinite(maxClipLoops) && maxClipLoops > 0 ? maxClipLoops : 3;

  return playlist.reduce((total, clip) => {
    const duration = Number(clip.durationSeconds ?? clip.assetDurationSeconds);

    return Number.isFinite(duration) && duration > 0
      ? total + Math.min(45, duration * Math.floor(loops))
      : total;
  }, 0);
}

export function providerIds(playlist) {
  return [...new Set(playlist.map((clip) => clip.providerId).filter(Boolean))];
}

export async function postJsonWithTimeout(
  fetchWithTimeout,
  url,
  payload,
  label,
) {
  const response = await fetchWithTimeout(url, {
    body: JSON.stringify(payload),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  const json = await response.json();

  if (!response.ok || json.ok === false) {
    throw new Error(
      `${label} failed (${response.status}): ${JSON.stringify(json)}`,
    );
  }

  return json;
}

export async function cleanupProcessesByCommandFragment(
  fragment,
  { settleMs = 1500 } = {},
) {
  await delay(settleMs);
  const before = await processesByCommandFragment(fragment);

  if (before.length > 0) {
    signalProcessGroups(before, "SIGTERM");
    await delay(1000);
  }

  const afterTerm = await processesByCommandFragment(fragment);

  if (afterTerm.length > 0) {
    signalProcessGroups(afterTerm, "SIGKILL");
    await delay(500);
  }

  return {
    afterKill: await processesByCommandFragment(fragment),
    afterTerm,
    before,
  };
}

export function remoteUrl(port, token, pathname) {
  const url = new URL(`http://127.0.0.1:${port}${pathname}`);
  url.searchParams.set("token", token);
  return url;
}

export function reserveLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export function recordDiskSample(
  samples,
  sample,
  { maxDiskGrowthMb, minFreeDiskMb },
) {
  const normalized = {
    atMs: Number(sample.atMs) || Date.now(),
    availableMb: roundMb(sample.availableMb),
    runtimeMeasuredAtMs:
      Number(sample.runtimeMeasuredAtMs) || Number(sample.atMs) || Date.now(),
    runtimeUsedMb: roundMb(sample.runtimeUsedMb),
    totalMb: roundMb(sample.totalMb),
  };
  samples.push(normalized);

  const startRuntimeUsedMb =
    samples[0]?.runtimeUsedMb ?? normalized.runtimeUsedMb;
  const growthMb = roundMb(
    Math.max(0, normalized.runtimeUsedMb - startRuntimeUsedMb),
  );

  if (normalized.availableMb < minFreeDiskMb) {
    throw new Error(
      `disk free limit breached ${normalized.availableMb}MB < ${minFreeDiskMb}MB`,
    );
  }

  if (growthMb > maxDiskGrowthMb) {
    throw new Error(
      `disk growth limit exceeded ${growthMb}MB > ${maxDiskGrowthMb}MB`,
    );
  }

  return normalized;
}

export async function sampleDiskSpace(
  targetPath,
  samples,
  limits,
  { forceRuntimeMeasure = false } = {},
) {
  const atMs = Date.now();
  const previous = samples.at(-1);
  const shouldMeasureRuntime =
    forceRuntimeMeasure ||
    !previous ||
    atMs - Number(previous.runtimeMeasuredAtMs ?? 0) >= 5000;
  const [stats, runtimeUsedMb] = await Promise.all([
    fs.statfs(targetPath),
    shouldMeasureRuntime
      ? directorySizeMb(targetPath)
      : Promise.resolve(previous.runtimeUsedMb),
  ]);
  const blockSize = Number(stats.bsize);

  return recordDiskSample(
    samples,
    {
      atMs,
      availableMb: (Number(stats.bavail) * blockSize) / (1024 * 1024),
      runtimeMeasuredAtMs: shouldMeasureRuntime
        ? atMs
        : previous.runtimeMeasuredAtMs,
      runtimeUsedMb,
      totalMb: (Number(stats.blocks) * blockSize) / (1024 * 1024),
    },
    limits,
  );
}

export async function sampleMemory(pid, samples, limits) {
  const snapshot = await processTreeSnapshot(pid);

  if (!snapshot) {
    return;
  }

  const breakdown = {};
  for (const process of snapshot.processes) {
    breakdown[process.kind] =
      (breakdown[process.kind] ?? 0) + process.rssKb / 1024;
  }

  return recordMemorySample(
    samples,
    {
      atMs: Date.now(),
      breakdown,
      processes: snapshot.processes.map((process) => ({
        kind: process.kind,
        pid: process.pid,
        ppid: process.ppid,
        rssMb: process.rssKb / 1024,
      })),
      rendererRssMb: breakdown["electron-renderer"] ?? 0,
      rssMb: snapshot.rssKb / 1024,
    },
    limits,
  );
}

export function recordMemorySample(samples, sample, limits) {
  const normalized = {
    atMs: Number(sample.atMs) || Date.now(),
    breakdown: normalizeMemoryBreakdown(sample.breakdown),
    processes: normalizeMemoryProcesses(sample.processes),
    rendererRssMb: roundMb(sample.rendererRssMb),
    rssMb: roundMb(sample.rssMb),
  };
  samples.push(normalized);

  if (normalized.rendererRssMb > limits.maxRendererRssMb) {
    throw new Error(
      `renderer rss limit exceeded ${normalized.rendererRssMb}MB > ${limits.maxRendererRssMb}MB (${memoryBreakdownText(normalized.breakdown)})`,
    );
  }

  if (normalized.rssMb > limits.maxRssMb) {
    throw new Error(
      `process-tree rss limit exceeded ${normalized.rssMb}MB > ${limits.maxRssMb}MB (${memoryBreakdownText(normalized.breakdown)})`,
    );
  }

  return normalized;
}

export async function shutdownChild(target, closePromise) {
  killProcessTree(target.pid, "SIGTERM");
  const result = await waitForProcessClose(closePromise, 3000);

  if (result) {
    await delay(500);
    killProcessTree(target.pid, "SIGKILL");
    return result;
  }

  killProcessTree(target.pid, "SIGKILL");
  return await waitForProcessClose(closePromise, 3000);
}

export function summarizeMemory(samples, limits) {
  const rssValues = samples.map((sample) => sample.rssMb);
  const rendererRssValues = samples.map((sample) => sample.rendererRssMb ?? 0);
  const first = rssValues.at(0) ?? 0;
  const last = rssValues.at(-1) ?? 0;
  const peak = rssValues.length ? Math.max(...rssValues) : 0;
  const rendererPeak = rendererRssValues.length
    ? Math.max(...rendererRssValues)
    : 0;
  const peakSample = samples.find((sample) => sample.rssMb === peak);
  const rendererPeakSample = samples.find(
    (sample) => (sample.rendererRssMb ?? 0) === rendererPeak,
  );

  return {
    deltaMb: Math.round((last - first) * 10) / 10,
    endRssMb: last,
    endRendererRssMb: rendererRssValues.at(-1) ?? 0,
    maxRendererRssMb: limits.maxRendererRssMb,
    maxRssMb: limits.maxRssMb,
    peakBreakdown: peakSample?.breakdown ?? {},
    peakProcesses: peakSample?.processes ?? [],
    peakRendererRssMb: rendererPeak,
    peakRssMb: peak,
    rendererPeakBreakdown: rendererPeakSample?.breakdown ?? {},
    rendererPeakProcesses: rendererPeakSample?.processes ?? [],
    sampleCount: samples.length,
    startRendererRssMb: rendererRssValues.at(0) ?? 0,
    startRssMb: first,
  };
}

export function summarizeDisk(samples, { maxDiskGrowthMb, minFreeDiskMb }) {
  const availableValues = samples.map((sample) => sample.availableMb);
  const runtimeUsedValues = samples.map((sample) => sample.runtimeUsedMb);
  const startAvailableMb = availableValues.at(0) ?? 0;
  const endAvailableMb = availableValues.at(-1) ?? 0;
  const startRuntimeUsedMb = runtimeUsedValues.at(0) ?? 0;
  const endRuntimeUsedMb = runtimeUsedValues.at(-1) ?? 0;
  const maxRuntimeUsedMb = runtimeUsedValues.length
    ? Math.max(...runtimeUsedValues)
    : 0;
  const minAvailableMb = availableValues.length
    ? Math.min(...availableValues)
    : 0;

  return {
    endAvailableMb,
    endRuntimeUsedMb,
    maxFilesystemAvailableDropMb: roundMb(
      Math.max(0, startAvailableMb - minAvailableMb),
    ),
    maxDiskGrowthMb,
    maxObservedGrowthMb: roundMb(
      Math.max(0, maxRuntimeUsedMb - startRuntimeUsedMb),
    ),
    maxRuntimeUsedMb,
    minAvailableMb,
    minFreeDiskMb,
    sampleCount: samples.length,
    startAvailableMb,
    startRuntimeUsedMb,
    totalMb: samples.at(-1)?.totalMb ?? 0,
  };
}

function directorySizeMb(targetPath) {
  return new Promise((resolve, reject) => {
    const child = spawn("du", ["-sk", targetPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      const sizeKb = Number(stdout.trim().split(/\s+/u)[0]);

      if (code !== 0 || !Number.isFinite(sizeKb)) {
        reject(new Error(`du failed with code ${code}: ${stderr.trim()}`));
        return;
      }

      resolve(sizeKb / 1024);
    });
  });
}

function normalizeMemoryBreakdown(breakdown) {
  return Object.fromEntries(
    Object.entries(breakdown ?? {})
      .filter(([, value]) => Number.isFinite(Number(value)))
      .map(([kind, value]) => [kind, roundMb(value)])
      .sort(
        (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
      ),
  );
}

function normalizeMemoryProcesses(processes) {
  return (Array.isArray(processes) ? processes : [])
    .map((process) => ({
      kind: String(process?.kind ?? "other"),
      pid: Number(process?.pid) || 0,
      ppid: Number(process?.ppid) || 0,
      rssMb: roundMb(process?.rssMb),
    }))
    .filter((process) => process.pid > 0 && process.rssMb >= 0)
    .sort((left, right) => right.rssMb - left.rssMb || left.pid - right.pid)
    .slice(0, 12);
}

function memoryBreakdownText(breakdown) {
  const entries = Object.entries(breakdown);

  return entries.length
    ? entries.map(([kind, value]) => `${kind}=${value}MB`).join(", ")
    : "no classified processes";
}

export function waitForProcessClose(closePromise, timeoutMs) {
  return Promise.race([closePromise, delay(timeoutMs).then(() => null)]);
}

async function processesByCommandFragment(fragment) {
  const table = await readProcessTableWithCommand();
  const currentProcess = table.find((row) => row.pid === process.pid);

  return filterProcessesByCommandFragment(
    table,
    fragment,
    [process.pid],
    currentProcess ? [currentProcess.pgid] : [],
  );
}

export function filterProcessesByCommandFragment(
  table,
  fragment,
  excludedPids = [],
  excludedPgids = [],
) {
  const excluded = new Set(excludedPids);
  const excludedGroups = new Set(excludedPgids);

  return table
    .filter(
      (row) =>
        !excluded.has(row.pid) &&
        !excludedGroups.has(row.pgid) &&
        row.command.includes(fragment),
    )
    .map((row) => ({
      command: row.command.slice(0, 240),
      pgid: row.pgid,
      pid: row.pid,
      ppid: row.ppid,
      rssMb: Math.round((row.rssKb / 1024) * 10) / 10,
    }));
}

function readProcessTableWithCommand() {
  return new Promise((resolve, reject) => {
    const child = spawn("ps", ["-axo", "pid=,ppid=,pgid=,rss=,command="], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`ps failed with code ${code}: ${stderr}`));
        return;
      }

      resolve(
        stdout
          .trim()
          .split(/\n+/)
          .map((line) => {
            const match = line.match(
              /^\s*(\d+)\s+(\d+)\s+(-?\d+)\s+(\d+)\s+(.*)$/,
            );

            if (!match) {
              return null;
            }

            return {
              command: match[5],
              pgid: Number(match[3]),
              pid: Number(match[1]),
              ppid: Number(match[2]),
              rssKb: Number(match[4]),
            };
          })
          .filter(Boolean),
      );
    });
  });
}

function signalProcessGroups(processes, signal) {
  const pgids = new Set(processes.map((row) => row.pgid).filter(Boolean));

  for (const pgid of pgids) {
    try {
      process.kill(-pgid, signal);
    } catch {
      // The process group may already have exited between ps and kill.
    }
  }
}

function roundMb(value) {
  return Math.round(Number(value) * 10) / 10;
}
