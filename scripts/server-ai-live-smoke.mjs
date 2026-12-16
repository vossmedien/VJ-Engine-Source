#!/usr/bin/env node
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { root } from "./run-command.mjs";
import { killProcessTree, processTreeSnapshot } from "./process-guard.mjs";

const args = parseArgs(process.argv.slice(2));
const runtimeRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-server-ai-live-"),
);
const token = crypto.randomBytes(32).toString("base64url");
const tokenPath = path.join(runtimeRoot, "server-token");
const port = await reserveLoopbackPort();
const outputTail = [];
const startedAt = Date.now();
let activeStage = "start-server";
let failure = null;
let evidence = {};

await fs.writeFile(tokenPath, `${token}\n`, { mode: 0o600 });
const server = spawn(
  process.execPath,
  [
    "scripts/worker-cli.mjs",
    "-m",
    "vj_engine",
    "server",
    "serve",
    "--data-dir",
    runtimeRoot,
    "--export-dir",
    path.join(runtimeRoot, "exports"),
    "--token-file",
    tokenPath,
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--enable-ai-worker",
  ],
  {
    cwd: root,
    detached: true,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  },
);
const closePromise = new Promise((resolve) => {
  server.once("close", (code, signal) => resolve({ code, signal }));
});
for (const stream of [server.stdout, server.stderr]) {
  stream.on("data", (chunk) => appendTail(outputTail, chunk));
}

try {
  activeStage = "wait-for-server";
  const status = await waitForServer(port, token, args.startupTimeoutMs);
  if (!status.service?.aiWorkerConfigured) {
    throw new Error("Server AI worker is not configured.");
  }

  activeStage = "submit-google-job";
  const started = await requestJson(port, token, "/v1/jobs/ai", {
    method: "POST",
    body: {
      prompt:
        "Create energetic moving abstract club visuals with continuous camera motion",
      title: "Server Google AI Live Proof",
      seconds: 3,
      aspectRatio: "16:9",
      confirmedCost: true,
      mock: args.mock,
      trackContext: {
        title: "Server Live Proof",
        artist: "VJ Engine QA",
        genre: "techno",
        bpm: 120,
        contextSummary: "Fast private party energy and geometric motion",
      },
    },
  });
  const jobId = started.job?.id;
  if (!jobId) {
    throw new Error("Server AI endpoint did not return a job id.");
  }

  activeStage = "wait-for-google-job";
  const job = await waitForJob(port, token, jobId, args.jobTimeoutMs);
  await waitForRequestCleanup(runtimeRoot);
  const providerError = String(job.result?.error || job.error || "");
  const providerBlocked = isSpendCapError(providerError);
  const completed = job.status === "completed" && Boolean(job.result?.assetId);
  const jobLog = await requestText(port, token, `/v1/jobs/${jobId}/log`);
  const secret = process.env.GEMINI_API_KEY || "";

  evidence = {
    outcome: completed
      ? args.mock
        ? "mock-completed"
        : "completed"
      : providerBlocked
        ? "provider-blocked"
        : "failed",
    acceptanceCompleted: completed && !args.mock,
    providerReached: !args.mock && (completed || providerBlocked),
    providerBlocked,
    providerBlockReason: providerBlocked ? "spend-cap" : null,
    job: {
      id: job.id,
      status: job.status,
      returnCode: job.return_code,
      signal: job.signal,
      assetId: job.result?.assetId || null,
      mock: job.metadata?.mock,
      estimatedCostUsd: job.metadata?.estimatedCostUsd,
      error: providerError.slice(0, 1000),
    },
    security: {
      requestFilesRemaining: await countRequestFiles(runtimeRoot),
      tokenFileMode: (await fs.stat(tokenPath)).mode & 0o777,
      tokenLeaked: jobLog.includes(token),
      providerSecretLeaked: Boolean(secret && jobLog.includes(secret)),
    },
  };

  if (!completed && !providerBlocked) {
    throw new Error(providerError || `Server AI job ended as ${job.status}.`);
  }
} catch (error) {
  failure = error;
}

activeStage = failure ? activeStage : "shutdown";
const tracked = await processTreeSnapshot(server.pid).catch(() => null);
const trackedPids = tracked?.processes.map((process) => process.pid) ?? [];
killProcessTree(server.pid, "SIGTERM");
let closeResult = await Promise.race([
  closePromise,
  delay(3000).then(() => ({ code: null, signal: "timeout" })),
]);
if (processExists(server.pid)) {
  killProcessTree(server.pid, "SIGKILL");
  closeResult = await Promise.race([
    closePromise,
    delay(2000).then(() => ({ code: null, signal: "timeout" })),
  ]);
}
const remainingTrackedPids = trackedPids.filter(processExists);
const processCleanup = {
  appTreeGone: !processExists(server.pid),
  remainingTrackedPids,
  trackedPidCount: trackedPids.length,
};

if (!failure && (!processCleanup.appTreeGone || remainingTrackedPids.length)) {
  failure = new Error("Server process tree did not shut down cleanly.");
  activeStage = "shutdown";
}
if (
  !failure &&
  (evidence.security.requestFilesRemaining ||
    evidence.security.tokenLeaked ||
    evidence.security.providerSecretLeaked)
) {
  failure = new Error("Server AI security cleanup failed.");
  activeStage = "security-assertion";
}

const report = {
  ok: !failure,
  activeStage,
  durationMs: Date.now() - startedAt,
  ...evidence,
  processCleanup,
  closeResult,
  ...(failure
    ? {
        abortReason: safeText(failure),
        outputTail: safeOutput(outputTail.join(""), token),
      }
    : {}),
  runtimePreserved: true,
  runtimeRoot,
};
await writeReport(args.reportJson, report);
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.ok ? 0 : 1;

async function waitForServer(serverPort, authToken, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return await requestJson(serverPort, authToken, "/v1/status");
    } catch {
      await delay(250);
    }
  }
  throw new Error("Server did not become ready in time.");
}

async function waitForJob(serverPort, authToken, jobId, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const payload = await requestJson(
      serverPort,
      authToken,
      `/v1/jobs/${jobId}`,
    );
    if (
      ["completed", "failed", "cancelled", "interrupted"].includes(
        payload.job?.status,
      )
    ) {
      return payload.job;
    }
    await delay(1000);
  }
  throw new Error("Server AI job did not finish in time.");
}

async function requestJson(serverPort, authToken, pathname, options = {}) {
  const response = await fetch(`http://127.0.0.1:${serverPort}${pathname}`, {
    method: options.method || "GET",
    headers: {
      authorization: `Bearer ${authToken}`,
      ...(options.body ? { "content-type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || `HTTP ${response.status}`);
  }
  return payload;
}

async function requestText(serverPort, authToken, pathname) {
  const response = await fetch(`http://127.0.0.1:${serverPort}${pathname}`, {
    headers: { authorization: `Bearer ${authToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  return await response.text();
}

async function waitForRequestCleanup(dataDir) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if ((await countRequestFiles(dataDir)) === 0) {
      return;
    }
    await delay(100);
  }
  throw new Error("Server AI request file was not cleaned up.");
}

async function countRequestFiles(dataDir) {
  const requestDir = path.join(dataDir, "server-runtime", "requests");
  return (await fs.readdir(requestDir).catch(() => [])).length;
}

function isSpendCapError(message) {
  const normalized = message.toLowerCase();
  return ["429", "monthly spending cap", "spend cap", "spending cap"].some(
    (term) => normalized.includes(term),
  );
}

function appendTail(target, chunk) {
  target.push(String(chunk));
  while (target.join("").length > 16_000) {
    target.shift();
  }
}

function safeOutput(value, authToken) {
  let output = value.replaceAll(authToken, "[redacted]");
  const secret = process.env.GEMINI_API_KEY;
  if (secret) {
    output = output.replaceAll(secret, "[redacted]");
  }
  return output.replace(/([?&](?:key|token)=)[^&\s"']+/giu, "$1[redacted]");
}

function safeText(error) {
  return safeOutput(
    error instanceof Error ? error.message : String(error),
    token,
  );
}

function processExists(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function reserveLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const reservedPort =
        typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(reservedPort));
    });
  });
}

async function writeReport(reportPath, payload) {
  const absolute = path.resolve(root, reportPath);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, `${JSON.stringify(payload, null, 2)}\n`, {
    mode: 0o600,
  });
  await fs.chmod(absolute, 0o600);
}

function parseArgs(argv) {
  const parsed = {
    jobTimeoutMs: 600_000,
    mock: false,
    reportJson: "outputs/smokes/server-ai-live.report.json",
    startupTimeoutMs: 30_000,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--report-json") {
      parsed.reportJson = argv[++index] || parsed.reportJson;
    } else if (argument === "--mock") {
      parsed.mock = true;
    } else if (argument === "--job-timeout-ms") {
      parsed.jobTimeoutMs = Number(argv[++index]) || parsed.jobTimeoutMs;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  return parsed;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
