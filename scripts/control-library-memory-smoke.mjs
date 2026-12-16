#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {
  createTailBuffer,
  delay,
  fetchWithTimeout,
  randomSuffix,
  reserveLoopbackPort,
  sampleMemory,
  shutdownChild,
  summarizeMemory,
  waitForProcessClose,
} from "./network-smoke-helpers.mjs";
import { killProcessTree, processTreeSnapshot } from "./process-guard.mjs";
import { electronLaunchArgs, root } from "./run-command.mjs";
import { waitForDebuggerClient } from "./electron-cdp-client.mjs";

const WORKSPACES = new Set([
  "live",
  "library",
  "sets",
  "music",
  "automation",
  "status",
  "system",
]);
const args = parseArgs(process.argv.slice(2));
const sessionPath = path.join(args.dataDir, "set-autopilot-session.json");

if (await exists(sessionPath)) {
  throw new Error(
    `Refusing memory smoke with an active set-autopilot session: ${sessionPath}`,
  );
}

const appPort = await reserveLoopbackPort();
const debuggingPort = await reserveLoopbackPort();
const token = `control-memory-${randomSuffix()}`;
const memorySamples = [];
const limits = {
  maxRendererRssMb: args.maxRendererRssMb,
  maxRssMb: args.maxRssMb,
};
const outputTail = createTailBuffer();
const startedAt = Date.now();
let abortReason = "";
let childClosed = false;
let memoryTimer = null;
let measurementStart = 0;
let runtimeProcessCleanup = null;
let debuggerClient = null;
let resumedPreparation = null;
let finalPreparation = null;

const child = spawn("pnpm", electronLaunchArgs(), {
  cwd: root,
  detached: true,
  env: {
    ...process.env,
    VJ_ENGINE_DATA_DIR: args.dataDir,
    VJ_ENGINE_REMOTE_BIND_HOST: "127.0.0.1",
    VJ_ENGINE_REMOTE_DEBUGGING_PORT: String(debuggingPort),
    VJ_ENGINE_REMOTE_PORT: String(appPort),
    VJ_ENGINE_REMOTE_TOKEN: token,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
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

try {
  await sampleMemory(child.pid, memorySamples, limits);
  memoryTimer = setInterval(() => {
    void sampleMemory(child.pid, memorySamples, limits).catch((error) => {
      abortReason ||= error instanceof Error ? error.message : String(error);
      killProcessTree(child.pid, "SIGTERM");
    });
  }, args.sampleMs);

  const ready = await waitForLibraryReady();
  const workspace = await activateWorkspace();
  await delay(args.settleMs);
  if (args.resumePreparation) {
    resumedPreparation = await preparationCommand(
      args.resumePreparation,
      "resume",
    );
    finalPreparation = resumedPreparation;
  }
  throwIfAborted();
  measurementStart = memorySamples.length;
  await sampleMemory(child.pid, memorySamples, limits);
  const measurementStartedAt = Date.now();

  while (Date.now() - measurementStartedAt < args.durationMs) {
    throwIfAborted();
    if (args.resumePreparation) {
      finalPreparation = await preparationStatus(args.resumePreparation);
      if (finalPreparation.status !== "running") break;
    }
    await delay(Math.min(500, args.durationMs));
  }

  await sampleMemory(child.pid, memorySamples, limits);
  const cancelledPreparation =
    resumedPreparation && finalPreparation?.status === "running"
      ? await preparationCommand(args.resumePreparation, "cancel")
      : null;
  clearInterval(memoryTimer);
  debuggerClient?.close();
  debuggerClient = null;
  const closeResult = await shutdownChild(child, closePromise);
  runtimeProcessCleanup = await closedProcessTreeCleanup();
  const report = {
    ok: true,
    closeResult,
    dataDir: args.dataDir,
    durationMs: Date.now() - startedAt,
    libraryClipCount: ready.libraryClipCount,
    memory: summarizeMemory(memorySamples.slice(measurementStart), limits),
    playlistCount: ready.playlistCount,
    preparation: resumedPreparation
      ? {
          cancelled: cancelledPreparation,
          final: finalPreparation,
          resumed: resumedPreparation,
        }
      : null,
    runtimeProcessCleanup,
    timing: {
      completedAt: new Date().toISOString(),
      startedAt: new Date(startedAt).toISOString(),
    },
    workspace,
  };

  assertReport(report);
  await writeReport(report);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  clearInterval(memoryTimer);
  debuggerClient?.close();
  debuggerClient = null;
  killProcessTree(child.pid, "SIGTERM");
  await waitForProcessClose(closePromise, 3000);
  runtimeProcessCleanup = await closedProcessTreeCleanup().catch(
    (cleanupError) => ({
      cleanupError:
        cleanupError instanceof Error
          ? cleanupError.message
          : String(cleanupError),
    }),
  );
  const message = error instanceof Error ? error.message : String(error);
  const report = {
    ok: false,
    abortReason: abortReason || message,
    childClosed,
    dataDir: args.dataDir,
    memory: summarizeMemory(memorySamples.slice(measurementStart), limits),
    outputTail: outputTail.value(),
    runtimeProcessCleanup,
  };

  await writeReport(report).catch(() => undefined);
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  clearInterval(memoryTimer);
  killProcessTree(child.pid, "SIGKILL");
}

async function waitForLibraryReady() {
  const deadline = Date.now() + args.startupTimeoutMs;

  while (Date.now() < deadline) {
    throwIfAborted();

    try {
      const response = await fetchWithTimeout(
        `http://127.0.0.1:${appPort}/api/remote/status?token=${encodeURIComponent(token)}`,
        {},
        5000,
      );

      if (response.ok) {
        const payload = await response.json();
        const libraryClipCount = Array.isArray(payload.libraryClips)
          ? payload.libraryClips.length
          : 0;

        if (libraryClipCount >= args.minLibraryClips) {
          return {
            libraryClipCount,
            playlistCount: Array.isArray(payload.playerState?.playlist)
              ? payload.playerState.playlist.length
              : 0,
          };
        }
      }
    } catch {
      // The remote server may still be starting.
    }

    await delay(250);
  }

  throw new Error(
    `library did not reach ${args.minLibraryClips} clips within ${args.startupTimeoutMs}ms`,
  );
}

async function activateWorkspace() {
  debuggerClient = await waitForDebuggerClient({
    port: debuggingPort,
    timeoutMs: args.startupTimeoutMs,
  });
  const deadline = Date.now() + args.startupTimeoutMs;
  const expression = `(() => {
    const button = document.querySelector('#workspace-tab-${args.workspace}');
    if (!(button instanceof HTMLButtonElement)) return false;
    button.click();
    return true;
  })()`;
  let activated = false;
  while (Date.now() < deadline && !activated) {
    const activation = await debuggerClient.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
    });
    activated = activation.result?.value === true;
    if (!activated) await delay(250);
  }
  if (!activated) {
    throw new Error(`workspace unavailable: ${args.workspace}`);
  }
  await delay(500);
  const inventory = await debuggerClient.send("Runtime.evaluate", {
    expression: `(() => ({
      active: document.querySelector('.workspace-shell')?.dataset.activeWorkspace,
      images: document.querySelectorAll('img').length,
      videos: document.querySelectorAll('video').length,
      panels: [...document.querySelectorAll('.player-grid > section')]
        .map((element) => element.className),
    }))()`,
    returnByValue: true,
  });
  const value = inventory.result?.value;
  if (!value || value.active !== args.workspace) {
    throw new Error(`workspace activation failed: ${args.workspace}`);
  }
  return value;
}

async function preparationCommand(jobId, action) {
  const response = await fetchWithTimeout(
    `http://127.0.0.1:${appPort}/api/event-sets/preparations/${encodeURIComponent(jobId)}/${action}?token=${encodeURIComponent(token)}`,
    { method: "POST" },
    15_000,
  );
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(
      `preparation ${action} failed: ${payload?.error ?? response.status}`,
    );
  }
  const result = payload.result ?? {};
  return {
    id: result.id,
    revision: result.revision,
    status: result.status,
  };
}

async function preparationStatus(jobId) {
  const response = await fetchWithTimeout(
    `http://127.0.0.1:${appPort}/api/event-sets/status?token=${encodeURIComponent(token)}`,
    {},
    15_000,
  );
  const payload = await response.json();
  const preparation = payload.result?.preparation;
  if (!response.ok || preparation?.id !== jobId) {
    throw new Error(
      `preparation status failed: ${payload?.error ?? response.status}`,
    );
  }
  return {
    id: preparation.id,
    poolReady: preparation.poolReady,
    readyTracks: preparation.readyTracks,
    revision: preparation.revision,
    status: preparation.status,
    totalTracks: preparation.totalTracks,
  };
}

async function closedProcessTreeCleanup() {
  await delay(1500);
  const snapshot = await processTreeSnapshot(child.pid);
  const remaining = snapshot?.processes ?? [];

  return {
    afterKill: remaining,
    afterTerm: remaining,
    before: remaining,
  };
}

function assertReport(report) {
  if (
    report.memory.sampleCount < 2 ||
    report.memory.peakRendererRssMb > report.memory.maxRendererRssMb ||
    report.memory.peakRssMb > report.memory.maxRssMb ||
    report.runtimeProcessCleanup.afterKill.length > 0
  ) {
    throw new Error("control library memory smoke failed");
  }
}

function throwIfAborted() {
  if (abortReason) {
    throw new Error(abortReason);
  }

  if (childClosed) {
    throw new Error("electron app exited unexpectedly");
  }
}

async function writeReport(report) {
  if (!args.reportJson) {
    return;
  }

  await fs.mkdir(path.dirname(args.reportJson), { recursive: true });
  await fs.writeFile(args.reportJson, `${JSON.stringify(report, null, 2)}\n`);
}

async function exists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function parseArgs(argv) {
  const parsed = {
    dataDir: "",
    durationMs: 60_000,
    maxRendererRssMb: 1536,
    maxRssMb: 4096,
    minLibraryClips: 100,
    reportJson: "",
    resumePreparation: "",
    sampleMs: 1000,
    settleMs: 10_000,
    startupTimeoutMs: 60_000,
    workspace: "live",
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--data-dir") {
      parsed.dataDir = path.resolve(String(argv[++index] ?? ""));
    } else if (arg === "--duration-ms") {
      parsed.durationMs = boundedInt(
        argv[++index],
        5000,
        3_600_000,
        parsed.durationMs,
      );
    } else if (arg === "--max-renderer-rss-mb") {
      parsed.maxRendererRssMb = boundedInt(
        argv[++index],
        256,
        65_536,
        parsed.maxRendererRssMb,
      );
    } else if (arg === "--max-rss-mb") {
      parsed.maxRssMb = boundedInt(argv[++index], 256, 65_536, parsed.maxRssMb);
    } else if (arg === "--min-library-clips") {
      parsed.minLibraryClips = boundedInt(
        argv[++index],
        1,
        500,
        parsed.minLibraryClips,
      );
    } else if (arg === "--report-json") {
      parsed.reportJson = path.resolve(root, String(argv[++index] ?? ""));
    } else if (arg === "--resume-preparation") {
      parsed.resumePreparation = String(argv[++index] ?? "").trim();
    } else if (arg === "--sample-ms") {
      parsed.sampleMs = boundedInt(argv[++index], 250, 10_000, parsed.sampleMs);
    } else if (arg === "--settle-ms") {
      parsed.settleMs = boundedInt(argv[++index], 0, 120_000, parsed.settleMs);
    } else if (arg === "--startup-timeout-ms") {
      parsed.startupTimeoutMs = boundedInt(
        argv[++index],
        1000,
        300_000,
        parsed.startupTimeoutMs,
      );
    } else if (arg === "--workspace") {
      const workspace = String(argv[++index] ?? "");
      if (!WORKSPACES.has(workspace)) {
        throw new Error(`Unsupported workspace: ${workspace}`);
      }
      parsed.workspace = workspace;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!parsed.dataDir) {
    throw new Error("--data-dir is required");
  }

  return parsed;
}

function boundedInt(value, min, max, fallback) {
  const parsed = Number(value);

  return Number.isFinite(parsed)
    ? Math.min(max, Math.max(min, Math.floor(parsed)))
    : fallback;
}
