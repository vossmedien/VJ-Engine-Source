#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { electronLaunchArgs, root } from "./run-command.mjs";
import { killProcessTree, processTreeRssKb } from "./process-guard.mjs";
import {
  seedRuntime,
  writeSetAutopilotSnapshot,
} from "./set-autopilot-long-runtime-smoke-seed.mjs";

const SLOT_SECONDS = 45;
const DEFAULT_TARGET_SECONDS = 120 * 60;
const args = parseArgs(process.argv.slice(2));
const runtimeRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-set-long-runtime-"),
);
const appPort = await reserveLoopbackPort();
const token = `set-long-runtime-${randomSuffix()}`;
const memorySamples = [];
let abortReason = "";
let childClosed = false;

await seedRuntime(runtimeRoot, args);
await writeSetAutopilotSnapshot(runtimeRoot, args);

const child = spawn("pnpm", electronLaunchArgs(), {
  cwd: root,
  detached: true,
  env: {
    ...process.env,
    VJ_ENGINE_DATA_DIR: runtimeRoot,
    VJ_ENGINE_REMOTE_BIND_HOST: "127.0.0.1",
    VJ_ENGINE_REMOTE_DEBUGGING_PORT: "",
    VJ_ENGINE_REMOTE_PORT: String(appPort),
    VJ_ENGINE_REMOTE_TOKEN: token,
  },
  stdio: ["ignore", "pipe", "pipe"],
});

const outputTail = createTailBuffer();
const closePromise = new Promise((resolve) => {
  child.on("close", (code, signal) => {
    childClosed = true;
    resolve({ code, signal });
  });
});

child.stdout.on("data", (chunk) => outputTail.push(chunk));
child.stderr.on("data", (chunk) => outputTail.push(chunk));
child.on("error", (error) => {
  abortReason ||= error instanceof Error ? error.message : String(error);
});

const memoryTimer = setInterval(() => {
  void sampleMemory(child.pid, memorySamples, args.maxRssMb).catch((error) => {
    abortReason ||= error instanceof Error ? error.message : String(error);
    killProcessTree(child.pid, "SIGTERM");
  });
}, args.sampleMs);

try {
  await waitForRemoteReady(appPort, token);
  await command(appPort, token, { command: "refresh-library" });
  const completion = await waitForTargetCoverage(appPort, token);
  const closeResult = await shutdownChild(child, closePromise);
  clearInterval(memoryTimer);

  const report = {
    ok: true,
    assetCount: args.assetCount,
    closeResult,
    completion,
    memory: summarizeMemory(memorySamples, args.maxRssMb),
    remotePort: appPort,
    request: {
      targetCount: args.targetCount,
      targetDurationSeconds: args.targetDurationSeconds,
    },
    runtimeRoot: args.keepData ? runtimeRoot : "[temp-deleted]",
  };

  assertReport(report);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  clearInterval(memoryTimer);
  killProcessTree(child.pid, "SIGTERM");
  await waitForProcessClose(closePromise, 3000);
  const message = error instanceof Error ? error.message : String(error);
  console.error(
    JSON.stringify(
      {
        ok: false,
        abortReason: abortReason || message,
        childClosed,
        memory: summarizeMemory(memorySamples, args.maxRssMb),
        outputTail: outputTail.value(),
        runtimeRoot: args.keepData ? runtimeRoot : "[temp-deleted]",
      },
      null,
      2,
    ),
  );
  process.exitCode = 1;
} finally {
  clearInterval(memoryTimer);
  killProcessTree(child.pid, "SIGKILL");
  if (!args.keepData) {
    await fs.rm(runtimeRoot, { force: true, recursive: true });
  }
}

async function waitForTargetCoverage(port, token) {
  const startedAt = Date.now();
  let lastSnapshot = null;

  while (Date.now() - startedAt < args.timeoutMs) {
    throwIfAborted();
    const payload = await status(port, token);
    const playlist = payload.playerState?.playlist ?? [];
    const coverageSeconds = playlistCoverageSeconds(
      playlist,
      payload.playerState,
    );
    const providerIds = uniqueProviderIds(playlist);
    const duplicateAssetList = duplicateAssetIds(playlist);
    lastSnapshot = {
      coverageSeconds,
      duplicateAssetIds: duplicateAssetList,
      playlistCount: playlist.length,
      providerIds,
    };

    if (
      coverageSeconds >= args.targetDurationSeconds &&
      playlist.length >= args.targetCount &&
      providerIds.includes("uploads") &&
      providerIds.includes("local-folder") &&
      duplicateAssetList.length === 0
    ) {
      return {
        ...lastSnapshot,
        firstClipId: playlist.at(0)?.id ?? null,
        lastClipId: playlist.at(-1)?.id ?? null,
        targetReached: true,
      };
    }

    await delay(args.pollMs);
  }

  throw new Error(
    `long set target not reached: ${JSON.stringify(lastSnapshot)}`,
  );
}

async function waitForRemoteReady(port, token) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < args.startupTimeoutMs) {
    throwIfAborted();
    try {
      const payload = await status(port, token);

      if (payload.ok && payload.remote?.enabled) {
        return payload;
      }
    } catch {
      // App is still starting.
    }
    await delay(250);
  }

  throw new Error("remote server did not become ready");
}

async function command(port, token, payload) {
  const response = await fetchWithTimeout(
    remoteUrl(port, token, "/api/remote/command"),
    {
      body: JSON.stringify(payload),
      headers: { "content-type": "application/json" },
      method: "POST",
    },
  );
  const json = await response.json();

  if (!response.ok || json.ok === false) {
    throw new Error(
      `remote command failed (${response.status}): ${JSON.stringify(json)}`,
    );
  }

  return json;
}

async function status(port, token) {
  const response = await fetchWithTimeout(
    remoteUrl(port, token, "/api/remote/status"),
  );
  const json = await response.json();

  if (!response.ok || json.ok === false) {
    throw new Error(`remote status failed (${response.status})`);
  }

  return json;
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), args.fetchTimeoutMs);

  if (typeof timeout === "object" && "unref" in timeout) {
    timeout.unref();
  }

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function sampleMemory(pid, samples, maxRssMb) {
  const rssKb = await processTreeRssKb(pid);

  if (rssKb === null) {
    return;
  }

  const rssMb = Math.round((rssKb / 1024) * 10) / 10;
  samples.push({ atMs: Date.now(), rssMb });

  if (rssMb > maxRssMb) {
    throw new Error(`rss limit exceeded ${rssMb}MB > ${maxRssMb}MB`);
  }
}

async function shutdownChild(target, closePromise) {
  killProcessTree(target.pid, "SIGTERM");
  const result = await waitForProcessClose(closePromise, 3000);

  if (result) {
    return result;
  }

  killProcessTree(target.pid, "SIGKILL");
  return await waitForProcessClose(closePromise, 3000);
}

function playlistCoverageSeconds(playlist, playerState) {
  const maxClipLoops = Number(playerState?.visual?.settings?.maxClipLoops);
  const loops =
    Number.isFinite(maxClipLoops) && maxClipLoops > 0 ? maxClipLoops : 3;

  return playlist.reduce((total, clip) => {
    const duration = Number(clip.durationSeconds ?? clip.assetDurationSeconds);

    return Number.isFinite(duration) && duration > 0
      ? total + Math.min(SLOT_SECONDS, duration * Math.floor(loops))
      : total;
  }, 0);
}

function duplicateAssetIds(playlist) {
  const seen = new Set();
  const duplicates = new Set();

  for (const clip of playlist) {
    const assetId = clip.assetId ?? clip.id;

    if (seen.has(assetId)) {
      duplicates.add(assetId);
    }
    seen.add(assetId);
  }

  return [...duplicates];
}

function uniqueProviderIds(playlist) {
  return [...new Set(playlist.map((clip) => clip.providerId).filter(Boolean))];
}

function assertReport(report) {
  if (
    !report.ok ||
    !report.completion.targetReached ||
    report.completion.coverageSeconds < args.targetDurationSeconds ||
    report.completion.playlistCount < args.targetCount ||
    report.completion.duplicateAssetIds.length > 0 ||
    !report.completion.providerIds.includes("uploads") ||
    !report.completion.providerIds.includes("local-folder") ||
    report.memory.peakRssMb > report.memory.maxRssMb
  ) {
    throw new Error(`long runtime smoke failed: ${JSON.stringify(report)}`);
  }
}

function summarizeMemory(samples, maxRssMb) {
  const rssValues = samples.map((sample) => sample.rssMb);
  const first = rssValues.at(0) ?? 0;
  const last = rssValues.at(-1) ?? 0;
  const peak = rssValues.length ? Math.max(...rssValues) : 0;

  return {
    deltaMb: Math.round((last - first) * 10) / 10,
    endRssMb: last,
    maxRssMb,
    peakRssMb: peak,
    sampleCount: samples.length,
    startRssMb: first,
  };
}

function parseArgs(argv) {
  const parsed = {
    clipDurationSeconds: 15,
    fetchTimeoutMs: 8_000,
    keepData: false,
    maxRssMb: 4096,
    pollMs: 500,
    sampleMs: 1000,
    startupTimeoutMs: 30_000,
    targetDurationSeconds: DEFAULT_TARGET_SECONDS,
    timeoutMs: 60_000,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--clip-duration-seconds") {
      parsed.clipDurationSeconds = boundedInt(
        argv[++index],
        5,
        90,
        parsed.clipDurationSeconds,
      );
    } else if (arg === "--fetch-timeout-ms") {
      parsed.fetchTimeoutMs = boundedInt(
        argv[++index],
        1_000,
        60_000,
        parsed.fetchTimeoutMs,
      );
    } else if (arg === "--keep-data") {
      parsed.keepData = true;
    } else if (arg === "--max-rss-mb") {
      parsed.maxRssMb = boundedInt(argv[++index], 256, 65536, parsed.maxRssMb);
    } else if (arg === "--poll-ms") {
      parsed.pollMs = boundedInt(argv[++index], 100, 10_000, parsed.pollMs);
    } else if (arg === "--sample-ms") {
      parsed.sampleMs = boundedInt(argv[++index], 250, 10_000, parsed.sampleMs);
    } else if (arg === "--startup-timeout-ms") {
      parsed.startupTimeoutMs = boundedInt(
        argv[++index],
        1_000,
        120_000,
        parsed.startupTimeoutMs,
      );
    } else if (arg === "--target-duration-seconds") {
      parsed.targetDurationSeconds = boundedInt(
        argv[++index],
        60,
        12 * 60 * 60,
        parsed.targetDurationSeconds,
      );
    } else if (arg === "--timeout-ms") {
      parsed.timeoutMs = boundedInt(
        argv[++index],
        5_000,
        300_000,
        parsed.timeoutMs,
      );
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return {
    ...parsed,
    assetCount: Math.ceil(parsed.targetDurationSeconds / SLOT_SECONDS),
    targetCount: Math.ceil(parsed.targetDurationSeconds / SLOT_SECONDS),
  };
}

function remoteUrl(port, token, pathname) {
  const url = new URL(`http://127.0.0.1:${port}${pathname}`);
  url.searchParams.set("token", token);
  return url;
}

function reserveLoopbackPort() {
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

function waitForProcessClose(closePromise, timeoutMs) {
  return Promise.race([closePromise, delay(timeoutMs).then(() => null)]);
}

function throwIfAborted() {
  if (abortReason) {
    throw new Error(abortReason);
  }

  if (childClosed) {
    throw new Error("electron app exited unexpectedly");
  }
}

function createTailBuffer() {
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

function boundedInt(value, min, max, fallback) {
  const parsed = Number(value);

  return Number.isFinite(parsed)
    ? Math.min(max, Math.max(min, Math.floor(parsed)))
    : fallback;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomSuffix() {
  return Math.random().toString(36).slice(2).padEnd(12, "0");
}
