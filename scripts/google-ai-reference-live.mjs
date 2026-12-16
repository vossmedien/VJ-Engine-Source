#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { electronLaunchArgs, root, run } from "./run-command.mjs";
import {
  killProcessTree,
  processTreeRssKb,
  processTreeSnapshot,
} from "./process-guard.mjs";

const args = parseArgs(process.argv.slice(2));
const runtimeRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-google-reference-live-"),
);
const referencePath = path.join(runtimeRoot, "reference-pattern.png");
const remotePort = await reserveLoopbackPort();
const token = `google-reference-${randomSuffix()}`;
const outputTail = createTailBuffer();
const memorySamples = [];
const startedAt = Date.now();
let activeStage = "generate-reference";
let evidence = {};
let failure = null;

await generateReferenceImage(referencePath);

const appProcess = spawn("pnpm", electronLaunchArgs(), {
  cwd: root,
  detached: true,
  env: {
    ...process.env,
    VJ_ENGINE_DATA_DIR: runtimeRoot,
    VJ_ENGINE_REMOTE_BIND_HOST: "127.0.0.1",
    VJ_ENGINE_REMOTE_DEBUGGING_PORT: "",
    VJ_ENGINE_REMOTE_PORT: String(remotePort),
    VJ_ENGINE_REMOTE_TOKEN: token,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
const appClosePromise = new Promise((resolve) => {
  appProcess.on("close", (code, signal) => resolve({ code, signal }));
});
appProcess.stdout.on("data", (chunk) => outputTail.push(chunk));
appProcess.stderr.on("data", (chunk) => outputTail.push(chunk));

try {
  activeStage = "wait-for-remote";
  await waitForRemoteReady(remotePort, token, args.startupTimeoutMs);
  await sampleMemory(appProcess.pid, memorySamples, args.maxRssMb);

  activeStage = "upload-reference";
  const reference = await uploadReference(remotePort, token, referencePath);

  activeStage = "start-google-job";
  const startedJob = await startJob(remotePort, token, reference.id);
  const finalJob = isTerminalJob(startedJob)
    ? startedJob
    : await waitForTerminalJob({
        appPid: appProcess.pid,
        jobId: startedJob.id,
        maxRssMb: args.maxRssMb,
        memorySamples,
        port: remotePort,
        timeoutMs: args.jobTimeoutMs,
        token,
      });

  activeStage = "verify-ingest";
  const jobsPayload = await getJson(remotePort, token, "/api/ai-video/jobs");
  const runtimeStatus = await getJson(remotePort, token, "/api/remote/status");
  evidence = buildEvidence({
    budget: jobsPayload.budget,
    finalJob,
    reference,
    runtimeStatus,
  });

  if (finalJob.status !== "completed") {
    throw new Error(finalJob.error || `Google job ended as ${finalJob.status}`);
  }
} catch (error) {
  failure = error;
}

activeStage = failure ? activeStage : "shutdown";
const trackedSnapshot = await processTreeSnapshot(appProcess.pid).catch(
  () => null,
);
const trackedPids =
  trackedSnapshot?.processes.map((process) => process.pid) ?? [];
const appCloseResult = await shutdownApp(appProcess, appClosePromise);
const remainingTrackedPids = trackedPids.filter(processExists);
const processCleanup = {
  appTreeGone: !processExists(appProcess.pid),
  remainingTrackedPids,
  trackedPidCount: trackedPids.length,
};

if (!failure) {
  try {
    assertEvidence(evidence, processCleanup);
  } catch (error) {
    failure = error;
    activeStage = "assert-evidence";
  }
}

const report = {
  ok: !failure,
  activeStage,
  appCloseResult,
  durationMs: Date.now() - startedAt,
  ...evidence,
  memory: summarizeMemory(memorySamples),
  processCleanup,
  ...(failure
    ? {
        abortReason: redactSecrets(
          failure instanceof Error ? failure.message : String(failure),
          token,
        ),
        outputTail: redactSecrets(outputTail.value(), token),
      }
    : {}),
  runtimePreserved: Boolean(failure || args.keepData),
  runtimeRoot: failure || args.keepData ? runtimeRoot : null,
};

await writeReport(args.reportJson, report);
killProcessTree(appProcess.pid, "SIGKILL");

if (!failure && !args.keepData) {
  await fs.rm(runtimeRoot, { force: true, recursive: true });
}

if (failure) {
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify(report, null, 2));
}

async function generateReferenceImage(outputPath) {
  await run(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=512x512:rate=1",
      "-frames:v",
      "1",
      outputPath,
    ],
    { stdio: "ignore", timeoutMs: 30_000 },
  );
  await fs.chmod(outputPath, 0o600);
}

async function uploadReference(port, authToken, filePath) {
  const response = await fetch(
    remoteUrl(
      port,
      authToken,
      "/api/ai-video/reference-images?filename=qa-reference-pattern.png",
    ),
    {
      body: await fs.readFile(filePath),
      headers: { "content-type": "image/png" },
      method: "POST",
    },
  );
  const payload = await response.json();

  if (!response.ok || payload.ok === false || !payload.image?.id) {
    throw new Error(
      `Reference upload failed (${response.status}): ${payload.error ?? "unknown"}`,
    );
  }

  return payload.image;
}

async function startJob(port, authToken, referenceImageId) {
  const response = await fetch(
    remoteUrl(port, authToken, "/api/ai-video/jobs"),
    {
      body: JSON.stringify({
        aspectRatio: "16:9",
        confirmedCost: true,
        playNext: true,
        prompt:
          "Transform the reference pattern into a real moving architectural light installation at a private electronic music event. Continuous camera motion, no text, no logos, no watermark.",
        referenceImageConsentConfirmed: true,
        referenceImageIds: [referenceImageId],
        seconds: 3,
        title: "AI Reference Live QA",
        trackContext: {
          artist: "VJ Engine QA",
          bpm: 120,
          contextSource: "manual-summary",
          contextSummary:
            "Private electronic event, steady 120 BPM, architectural light installation.",
          providerId: "manual-setlist",
          source: "setlist",
          title: "Reference Live QA Track",
          trackId: "manual:google-reference-live-qa",
        },
      }),
      headers: { "content-type": "application/json" },
      method: "POST",
    },
  );
  const payload = await response.json();

  if (!response.ok || payload.ok === false || !payload.job?.id) {
    throw new Error(
      `Google job start failed (${response.status}): ${payload.error ?? "unknown"}`,
    );
  }

  return payload.job;
}

async function waitForTerminalJob({
  appPid,
  jobId,
  maxRssMb,
  memorySamples: samples,
  port,
  timeoutMs,
  token: authToken,
}) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const payload = await getJson(
      port,
      authToken,
      `/api/ai-video/jobs/${jobId}`,
    );

    if (payload.job && isTerminalJob(payload.job)) {
      return payload.job;
    }

    await sampleMemory(appPid, samples, maxRssMb);
    await delay(args.pollMs);
  }

  throw new Error("Google reference job did not finish before timeout");
}

function buildEvidence({ budget, finalJob, reference, runtimeStatus }) {
  const playlist = Array.isArray(runtimeStatus?.playerState?.playlist)
    ? runtimeStatus.playerState.playlist
    : [];
  const library = Array.isArray(runtimeStatus?.libraryClips)
    ? runtimeStatus.libraryClips
    : [];
  const assetId = finalJob?.assetId ?? null;
  const playlistMatches = playlist.filter(
    (clip) => clip.assetId === assetId || clip.id === assetId,
  );
  const libraryAsset = library.find(
    (clip) => clip.assetId === assetId || clip.id === assetId,
  );

  return {
    budget: publicBudget(budget),
    ingest: {
      assetId,
      libraryReady: libraryAsset?.status === "ready",
      playlistMatches: playlistMatches.length,
      selectedForPlayback:
        playlistMatches.some(
          (clip) => clip.id === runtimeStatus?.playerState?.selectedClipId,
        ) || false,
    },
    job: publicJob(finalJob),
    providerBlocked: Boolean(budget?.providerBlocked),
    providerBlockReason: budget?.providerBlockReason ?? null,
    reference: {
      id: reference?.id ?? null,
      mimeType: reference?.mimeType ?? null,
      name: reference?.name ?? null,
      sizeBytes: reference?.sizeBytes ?? 0,
    },
  };
}

function publicJob(job) {
  return {
    assetId: job?.assetId ?? null,
    error: job?.error ?? null,
    estimatedCostUsd: job?.estimatedCostUsd ?? null,
    id: job?.id ?? null,
    mock: Boolean(job?.mock),
    referenceImageConsentConfirmed:
      job?.referenceImageConsentConfirmed === true,
    referenceImageIds: job?.referenceImageIds ?? [],
    status: job?.status ?? null,
    trackId: job?.trackContext?.trackId ?? null,
  };
}

function publicBudget(budget) {
  return {
    completedPaidUsd: budget?.completedPaidUsd ?? 0,
    failedPaidUsd: budget?.failedPaidUsd ?? 0,
    providerBlocked: Boolean(budget?.providerBlocked),
    providerBlockReason: budget?.providerBlockReason ?? null,
    remainingSessionUsd: budget?.remainingSessionUsd ?? 0,
    reservedPaidUsd: budget?.reservedPaidUsd ?? 0,
    sessionBudgetUsd: budget?.sessionBudgetUsd ?? 0,
  };
}

function assertEvidence(result, cleanup) {
  if (
    result.job.status !== "completed" ||
    result.job.mock ||
    result.job.estimatedCostUsd !== 0.3 ||
    !result.job.referenceImageConsentConfirmed ||
    result.job.referenceImageIds[0] !== result.reference.id ||
    result.job.trackId !== "manual:google-reference-live-qa" ||
    !result.ingest.assetId ||
    !result.ingest.libraryReady ||
    result.ingest.playlistMatches !== 1 ||
    !cleanup.appTreeGone ||
    cleanup.remainingTrackedPids.length > 0
  ) {
    throw new Error(
      `Google reference evidence incomplete: ${JSON.stringify(result)}`,
    );
  }
}

async function waitForRemoteReady(port, authToken, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    try {
      const payload = await getJson(port, authToken, "/api/remote/status");

      if (payload.ok && payload.remote?.enabled) {
        return;
      }
    } catch {
      // Electron is still starting.
    }

    await delay(200);
  }

  throw new Error("remote server did not become ready");
}

async function getJson(port, authToken, pathname) {
  const response = await fetch(remoteUrl(port, authToken, pathname));
  const payload = await response.json();

  if (!response.ok || payload.ok === false) {
    throw new Error(`Remote request failed (${response.status})`);
  }

  return payload;
}

async function sampleMemory(pid, samples, maxRssMb) {
  const rssKb = await processTreeRssKb(pid);

  if (rssKb === null) {
    return;
  }

  const rssMb = round(rssKb / 1024);
  samples.push({ atMs: Date.now(), rssMb });

  if (rssMb > maxRssMb) {
    throw new Error(`RSS limit exceeded: ${rssMb} MB > ${maxRssMb} MB`);
  }
}

function summarizeMemory(samples) {
  const values = samples.map((sample) => sample.rssMb);
  return {
    endRssMb: values.at(-1) ?? 0,
    peakRssMb: values.length ? Math.max(...values) : 0,
    sampleCount: values.length,
    startRssMb: values.at(0) ?? 0,
  };
}

async function shutdownApp(target, closePromise) {
  killProcessTree(target.pid, "SIGTERM");
  const graceful = await waitForClose(closePromise, 3000);

  if (graceful) {
    return graceful;
  }

  killProcessTree(target.pid, "SIGKILL");
  return await waitForClose(closePromise, 3000);
}

function waitForClose(closePromise, timeoutMs) {
  return Promise.race([closePromise, delay(timeoutMs).then(() => null)]);
}

function isTerminalJob(job) {
  return ["completed", "error", "cancelled"].includes(job?.status);
}

function remoteUrl(port, authToken, pathname) {
  const url = new URL(`http://127.0.0.1:${port}${pathname}`);
  url.searchParams.set("token", authToken);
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

async function writeReport(reportPath, payload) {
  const absolutePath = path.resolve(root, reportPath);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, `${JSON.stringify(payload, null, 2)}\n`, {
    mode: 0o600,
  });
  await fs.chmod(absolutePath, 0o600);
}

function parseArgs(argv) {
  const parsed = {
    jobTimeoutMs: 600_000,
    keepData: false,
    maxRssMb: 4096,
    pollMs: 5000,
    reportJson: "outputs/smokes/google-ai-reference-live.report.json",
    startupTimeoutMs: 30_000,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--") {
      continue;
    } else if (arg === "--keep-data") {
      parsed.keepData = true;
    } else if (arg === "--report-json") {
      parsed.reportJson = String(argv[++index] ?? parsed.reportJson);
    } else if (arg === "--job-timeout-ms") {
      parsed.jobTimeoutMs = boundedInt(
        argv[++index],
        30_000,
        1_800_000,
        parsed.jobTimeoutMs,
      );
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return parsed;
}

function boundedInt(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.min(max, Math.max(min, Math.floor(number)))
    : fallback;
}

function processExists(pid) {
  if (!Number.isFinite(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function redactSecrets(value, secret) {
  return String(value ?? "")
    .replaceAll(secret, "[REDACTED]")
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]");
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

function randomSuffix() {
  return Math.random().toString(36).slice(2).padEnd(12, "0");
}

function round(value) {
  return Math.round(Number(value) * 10) / 10;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
