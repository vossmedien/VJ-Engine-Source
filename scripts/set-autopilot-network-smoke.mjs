#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseNetworkSmokeArgs } from "./network-smoke-args.mjs";
import { summarizeNetworkSmokeCatalog } from "./network-smoke-catalog.mjs";
import { waitForJointProviderProof } from "./network-smoke-joint.mjs";
import { summarizeRuns } from "./network-smoke-run-summary.mjs";
import { electronLaunchArgs, root } from "./run-command.mjs";
import { killProcessTree } from "./process-guard.mjs";
import {
  cleanupProcessesByCommandFragment,
  createTailBuffer,
  delay,
  duplicateAssetIds,
  fetchWithTimeout as fetchWithTimeoutBase,
  nextNetworkStepTargetDuration,
  playlistAssetIds,
  playlistCoverageSeconds,
  providerIds,
  providerStepMadeCoverageProgress,
  randomSuffix,
  remoteUrl,
  reserveLoopbackPort,
  sampleDiskSpace,
  sampleMemory,
  shouldDemoteExhaustedProvider,
  shutdownChild,
  summarizeDisk,
  summarizeMemory,
  waitForProcessClose,
  writePrivateFile,
  writePrivateJsonFile,
} from "./network-smoke-helpers.mjs";

const PROVIDER_PROFILES = {
  pexels: {
    maxDownloads: 3,
    maxDurationSeconds: 180,
    perQueryLimit: 8,
    style: "real,dancer,footage,crowd",
    timeoutSeconds: 300,
  },
  pixabay: {
    maxDownloads: 3,
    maxDurationSeconds: 180,
    perQueryLimit: 8,
    style: "real,dancer,footage,crowd",
    timeoutSeconds: 300,
  },
  youtube: {
    maxDownloads: 3,
    maxDurationSeconds: 120,
    perQueryLimit: 12,
    style: "disco,dancer,footage",
    timeoutSeconds: 360,
  },
};

const args = parseNetworkSmokeArgs(process.argv.slice(2), {
  root,
  supportedProviderIds: Object.keys(PROVIDER_PROFILES),
});
const smokeStartedAt = Date.now();
await prepareOutputFiles(args);
const runtimeProvided = Boolean(args.dataDir);
const runtimeRoot = runtimeProvided
  ? await fs.realpath(args.dataDir)
  : await fs.mkdtemp(path.join(os.tmpdir(), "vj-set-network-"));
const appPort = await reserveLoopbackPort();
const token = `set-network-${randomSuffix()}`;
const diskSamples = [];
const memorySamples = [];
let abortReason = "";
let childClosed = false;
let latestStatus = null;
let latestRuns = [];
let receivedSignal = "";
let resourceTimer = null;
let runtimeProcessCleanup = null;
let signalShutdownStarted = false;
let smokeCompleted = false;

const child = spawn("pnpm", electronLaunchArgs(), {
  cwd: root,
  detached: true,
  env: {
    ...process.env,
    VJ_ENGINE_DATA_DIR: runtimeRoot,
    VJ_ENGINE_REMOTE_BIND_HOST: "127.0.0.1",
    VJ_ENGINE_REMOTE_DEBUGGING_PORT:
      process.env.VJ_ENGINE_REMOTE_DEBUGGING_PORT ?? "",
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

process.once("SIGINT", () => {
  requestSignalShutdown("SIGINT");
});
process.once("SIGTERM", () => {
  requestSignalShutdown("SIGTERM");
});

try {
  await sampleRuntimeResources();
  resourceTimer = setInterval(() => {
    void sampleRuntimeResources().catch((error) => {
      abortReason ||= error instanceof Error ? error.message : String(error);
      killProcessTree(child.pid, "SIGTERM");
    });
  }, args.sampleMs);
  await writeProgress("start", {
    disk: summarizeDisk(diskSamples, diskLimits()),
    remotePort: appPort,
    request: requestSummary(),
    runtimeRoot:
      args.keepData || runtimeProvided ? runtimeRoot : "[temp-deleted]",
  });
  const readyPayload = await waitForRemoteReady(appPort, token);
  await writeProgress("remote-ready", summarizeStatus(readyPayload));
  const providerReports = await runProviderSequence(appPort, token);

  const finalStatus = await status(appPort, token);
  latestStatus = finalStatus;
  const finalRuns = await curatorRuns(appPort, token);
  latestRuns = finalRuns.runs;
  const closeResult = await shutdownChild(child, closePromise);
  clearInterval(resourceTimer);
  runtimeProcessCleanup = await cleanupRuntimeProcesses();

  const report = {
    ok: true,
    catalog: summarizeNetworkSmokeCatalog(runtimeRoot),
    duplicateAssetIds: duplicateAssetIds(
      finalStatus.playerState?.playlist ?? [],
    ),
    exhaustedProviderIds: [
      ...new Set(
        providerReports
          .filter((provider) => provider.providerDemoted)
          .map((provider) => provider.providerId),
      ),
    ],
    disk: summarizeDisk(diskSamples, diskLimits()),
    finalPlaylistCount: finalStatus.playerState?.playlist?.length ?? 0,
    memory: summarizeMemory(memorySamples, memoryLimits()),
    outputOpenAfterSmoke: Boolean(finalStatus.playerState?.outputOpen),
    providerCoverage: providerIds(finalStatus.playerState?.playlist ?? []),
    providers: providerReports,
    remotePort: appPort,
    request: requestSummary(),
    runtimeRoot:
      args.keepData || runtimeProvided ? runtimeRoot : "[temp-deleted]",
    runtimePreserved: args.keepData || runtimeProvided,
    runtimeProcessCleanup,
    shutdown: closeResult,
    targetCoverageSeconds: playlistCoverageSeconds(
      finalStatus.playerState?.playlist ?? [],
      finalStatus.playerState,
    ),
    timing: {
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - smokeStartedAt,
      startedAt: new Date(smokeStartedAt).toISOString(),
    },
  };

  assertReport(report);
  await writeReport(report);
  await writeProgress("complete", report);
  console.log(JSON.stringify(report, null, 2));
  smokeCompleted = true;
} catch (error) {
  clearInterval(resourceTimer);
  killProcessTree(child.pid, "SIGTERM");
  await waitForProcessClose(closePromise, 3000);
  runtimeProcessCleanup = await cleanupRuntimeProcesses().catch(
    (cleanupError) => ({
      cleanupError:
        cleanupError instanceof Error
          ? cleanupError.message
          : String(cleanupError),
    }),
  );
  const message = error instanceof Error ? error.message : String(error);
  const failure =
    error instanceof Error && error.cause && typeof error.cause === "object"
      ? error.cause
      : null;
  const errorReport = {
    ok: false,
    abortReason: abortReason || message,
    catalog: summarizeNetworkSmokeCatalog(runtimeRoot),
    childClosed,
    disk: summarizeDisk(diskSamples, diskLimits()),
    failure,
    latestRuns: summarizeRuns(latestRuns),
    latestStatus: summarizeStatus(latestStatus),
    memory: summarizeMemory(memorySamples, memoryLimits()),
    outputTail: redactEphemeralSecrets(outputTail.value()),
    request: requestSummary(),
    runtimeRoot,
    runtimePreserved: true,
    runtimeProcessCleanup,
    timing: {
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - smokeStartedAt,
      startedAt: new Date(smokeStartedAt).toISOString(),
    },
  };
  await writeReport(errorReport).catch(() => undefined);
  await writeProgress("error", errorReport).catch(() => undefined);
  console.error(JSON.stringify(errorReport, null, 2));
  process.exitCode =
    receivedSignal === "SIGINT" ? 130 : receivedSignal ? 143 : 1;
} finally {
  clearInterval(resourceTimer);
  killProcessTree(child.pid, "SIGKILL");
  if (!args.keepData && !runtimeProvided && smokeCompleted) {
    await fs.rm(runtimeRoot, { force: true, recursive: true });
  }
}

function setAutopilotRequest(providerId, targetCount, targetDurationSeconds) {
  const profile = PROVIDER_PROFILES[providerId];

  return {
    cacheQuotaMb: args.cacheQuotaMb,
    maxDownloads: profile.maxDownloads,
    maxDurationSeconds: profile.maxDurationSeconds,
    minDurationSeconds: args.minDurationSeconds,
    minQualityScore: args.minQualityScore,
    perQueryLimit: profile.perQueryLimit,
    providers: [providerId],
    rejectTags: [],
    sourceMetadata: {
      autopilot_ai_budget_baseline_usd: 0,
      autopilot_ai_budget_usd: 0,
      autopilot_ai_refill_enabled: false,
      autopilot_runtime_minutes: 1,
      autopilot_target_count: targetCount,
      autopilot_target_duration_seconds: targetDurationSeconds,
      operation_scope: "set-autopilot",
      operation_title: `Set autopilot live network smoke: ${providerId}`,
    },
    style: profile.style,
    targetCount,
    targetDurationSeconds,
    timeoutSeconds: profile.timeoutSeconds,
  };
}

function jointAutopilotRequest() {
  const targetCount = Math.ceil(args.targetDurationSeconds / 45);
  const resumedPage = args.startStockPage || 0;

  return {
    cacheQuotaMb: args.cacheQuotaMb,
    maxDownloads: Math.max(6, args.providers.length * 4),
    maxDurationSeconds: 180,
    minDurationSeconds: args.minDurationSeconds,
    minQualityScore: args.minQualityScore,
    perQueryLimit: 80,
    providers: args.providers,
    rejectTags: [],
    sourceMetadata: {
      autopilot_ai_budget_baseline_usd: 0,
      autopilot_ai_budget_usd: 0,
      autopilot_ai_refill_enabled: false,
      ...(args.maxStepsConfigured
        ? { autopilot_max_continuation_attempts: args.maxSteps }
        : {}),
      autopilot_runtime_minutes: Math.ceil(args.targetDurationSeconds / 60),
      autopilot_target_count: targetCount,
      autopilot_target_duration_seconds: args.targetDurationSeconds,
      autopilot_query_limit: 4,
      ...(resumedPage
        ? {
            autopilot_continuation_attempt: resumedPage,
            autopilot_stalled_attempts: 0,
            autopilot_stock_page: resumedPage,
          }
        : {}),
      operation_scope: "set-autopilot",
      operation_title: "Set autopilot live joint-provider longrun",
    },
    style: "real,dancer,footage,crowd,night,retro,disco",
    targetCount,
    targetDurationSeconds: args.targetDurationSeconds,
    timeoutSeconds: 3600,
  };
}

async function runJointProviderSequence(port, token) {
  const request = jointAutopilotRequest();
  const beforeStatus = await status(port, token);
  const beforePlaylist = beforeStatus.playerState?.playlist ?? [];
  await writeProgress("joint-run-start", {
    providers: request.providers,
    targetCount: request.targetCount,
    targetDurationSeconds: request.targetDurationSeconds,
  });
  const started = await startCuratorRun(port, token, request);
  const proof = await waitForJointProviderProof({
    activeSetRuns,
    args,
    beforeAssetIds: playlistAssetIds(beforePlaylist),
    cancelActiveRuns: async (runs) =>
      await cancelActiveSetRuns(port, token, runs),
    diskLimits: diskLimits(),
    diskSamples,
    getRuns: async () => await curatorRuns(port, token),
    getStatus: async () => await status(port, token),
    initialRunId: started.run.id,
    memorySamples,
    onSnapshot: (currentStatus, runs) => {
      latestStatus = currentStatus;
      latestRuns = runs;
    },
    relatedProviderRuns,
    throwIfAborted,
    writeProgress,
  });

  return [
    {
      addedClipIds: proof.addedClips.map((clip) => clip.id),
      addedTitles: proof.addedClips.map((clip) => clip.title),
      candidateStatusCounts: mergedCandidateStatusCounts(proof.providerRuns),
      coverageAfterSeconds: proof.coverageSeconds,
      coverageBeforeSeconds: 0,
      finalPlaylistCount: proof.playlist.length,
      initialRunId: started.run.id,
      operationStatuses: proof.providerRuns.map((run) => ({
        batchTargetCount: run.operationBatchTargetCount ?? null,
        id: run.id,
        missingDurationSeconds: run.operationMissingDurationSeconds ?? null,
        operationScope: run.operationScope ?? null,
        parentId: run.operationParentId ?? null,
        readyAssetIds: readyAssetIds(run),
        status: run.status,
        workerExitCode: run.workerExitCode ?? null,
        workerExitSignal: run.workerExitSignal ?? null,
        workerTimeoutMs: run.workerTimeoutMs ?? null,
      })),
      providerErrors: mergedProviderErrors(proof.providerRuns),
      providerId: "joint",
      readyAssetIds: [...new Set(proof.providerRuns.flatMap(readyAssetIds))],
      step: 1,
      targetCount: request.targetCount,
      targetDurationSeconds: request.targetDurationSeconds,
    },
  ];
}

async function runProviderSequence(port, token) {
  if (args.jointProviders && args.targetDurationSeconds) {
    return await runJointProviderSequence(port, token);
  }

  const providerReports = [];
  const provenProviderIds = new Set();
  let activeProviderIds = [...args.providers];
  let stepCount = 0;

  while (true) {
    let cycleProgress = false;

    for (const providerId of [...activeProviderIds]) {
      const beforeStatus = await status(port, token);
      const beforePlaylist = beforeStatus.playerState?.playlist ?? [];
      const coverageBeforeSeconds = playlistCoverageSeconds(
        beforePlaylist,
        beforeStatus.playerState,
      );

      latestStatus = beforeStatus;

      if (coverageTargetReached(coverageBeforeSeconds)) {
        return providerReports;
      }

      stepCount += 1;
      assertStepBudget(stepCount);

      const stepReport = await runProviderStep({
        beforePlaylist,
        beforeStatus,
        port,
        providerId,
        stepCount,
        token,
      });

      const coverageProgressed = providerStepMadeCoverageProgress(stepReport);

      if (coverageProgressed) {
        provenProviderIds.add(providerId);
      }

      if (
        shouldDemoteExhaustedProvider({
          activeProviderIds,
          provenProviderIds,
          stepReport,
        })
      ) {
        activeProviderIds = activeProviderIds.filter(
          (activeProviderId) => activeProviderId !== providerId,
        );
        stepReport.activeProviderIdsAfterStep = [...activeProviderIds];
        stepReport.providerDemoted = true;
      }

      providerReports.push(stepReport);
      await writeProgress("provider-step", stepReport);
      cycleProgress ||= coverageProgressed;

      if (!args.targetDurationSeconds) {
        continue;
      }

      if (coverageTargetReached(stepReport.coverageAfterSeconds)) {
        return providerReports;
      }
    }

    if (!args.targetDurationSeconds) {
      return providerReports;
    }

    if (!cycleProgress) {
      throw new Error(
        "network fill stalled: full provider cycle added no clips",
      );
    }
  }
}

async function runProviderStep({
  beforePlaylist,
  beforeStatus,
  port,
  providerId,
  stepCount,
  token,
}) {
  const coverageBeforeSeconds = playlistCoverageSeconds(
    beforePlaylist,
    beforeStatus.playerState,
  );
  const targetCount = beforePlaylist.length + 1;
  const targetDurationSeconds = stepTargetDurationSeconds(
    coverageBeforeSeconds,
  );
  const request = setAutopilotRequest(
    providerId,
    targetCount,
    targetDurationSeconds,
  );
  await writeProgress("provider-step-start", {
    coverageBeforeSeconds,
    providerId,
    step: stepCount,
    targetCount,
    targetDurationSeconds,
  });
  const started = await startCuratorRun(port, token, request);
  const proof = await waitForProviderProof({
    allowNoYield: Boolean(args.targetDurationSeconds),
    beforeAssetIds: playlistAssetIds(beforePlaylist),
    initialRunId: started.run.id,
    port,
    providerId,
    targetCount,
    token,
  });
  const coverageAfterSeconds = playlistCoverageSeconds(
    proof.playlist,
    proof.status.playerState,
  );

  latestStatus = proof.status;
  latestRuns = proof.runs;

  return {
    addedClipIds: proof.addedClips.map((clip) => clip.id),
    addedTitles: proof.addedClips.map((clip) => clip.title),
    candidateStatusCounts: mergedCandidateStatusCounts(proof.providerRuns),
    coverageAfterSeconds,
    coverageBeforeSeconds,
    finalPlaylistCount: proof.playlist.length,
    initialRunId: started.run.id,
    noYield: proof.noYield,
    operationStatuses: proof.providerRuns.map((run) => ({
      id: run.id,
      operationScope: run.operationScope ?? null,
      parentId: run.operationParentId ?? null,
      readyAssetIds: readyAssetIds(run),
      status: run.status,
      workerExitCode: run.workerExitCode ?? null,
      workerExitSignal: run.workerExitSignal ?? null,
      workerTimeoutMs: run.workerTimeoutMs ?? null,
    })),
    providerErrors: mergedProviderErrors(proof.providerRuns),
    providerId,
    readyAssetIds: [...new Set(proof.providerRuns.flatMap(readyAssetIds))],
    step: stepCount,
    targetCount,
    targetDurationSeconds,
  };
}

function stepTargetDurationSeconds(coverageBeforeSeconds) {
  return nextNetworkStepTargetDuration({
    coverageBeforeSeconds,
    secondsPerProvider: args.secondsPerProvider,
    targetDurationSeconds: args.targetDurationSeconds,
  });
}

function coverageTargetReached(coverageSeconds) {
  return Boolean(
    args.targetDurationSeconds && coverageSeconds >= args.targetDurationSeconds,
  );
}

function assertStepBudget(stepCount) {
  if (!args.targetDurationSeconds || stepCount <= args.maxSteps) {
    return;
  }

  throw new Error(
    `network fill exceeded max steps ${args.maxSteps} before target coverage`,
  );
}

async function waitForProviderProof({
  allowNoYield = false,
  beforeAssetIds,
  initialRunId,
  port,
  providerId,
  targetCount,
  token,
}) {
  const startedAt = Date.now();
  let lastSnapshot = null;
  let lastRuns = [];
  let lastStatus = null;

  while (Date.now() - startedAt < args.providerTimeoutMs) {
    throwIfAborted();
    const [currentStatus, runsPayload] = await Promise.all([
      status(port, token),
      curatorRuns(port, token),
    ]);
    const playlist = currentStatus.playerState?.playlist ?? [];
    const providerRuns = relatedProviderRuns(runsPayload.runs, initialRunId);
    const addedClips = playlist.filter(
      (clip) =>
        clip.providerId === providerId &&
        !beforeAssetIds.has(clip.assetId ?? clip.id),
    );
    const activeRuns = activeSetRuns(runsPayload.runs);
    const duplicates = duplicateAssetIds(playlist);
    latestStatus = currentStatus;
    latestRuns = runsPayload.runs;
    lastRuns = runsPayload.runs;
    lastStatus = currentStatus;
    lastSnapshot = {
      activeSetRunIds: activeRuns.map((run) => run.id),
      duplicateAssetIds: duplicates,
      playlistCount: playlist.length,
      providerAdded: addedClips.length,
      providerRuns: providerRuns.map((run) => ({
        id: run.id,
        operationScope: run.operationScope ?? null,
        parentId: run.operationParentId ?? null,
        readyAssetIds: readyAssetIds(run),
        status: run.status,
      })),
      providerStatusCounts: mergedCandidateStatusCounts(providerRuns),
    };

    if (
      addedClips.length > 0 &&
      playlist.length >= targetCount &&
      activeRuns.length === 0 &&
      duplicates.length === 0
    ) {
      return {
        addedClips,
        playlist,
        providerRuns,
        runs: runsPayload.runs,
        status: currentStatus,
      };
    }

    const providerSettled =
      providerRuns.length > 0 &&
      providerRuns.every((run) => run.status !== "running");

    if (providerSettled && activeRuns.length === 0 && addedClips.length === 0) {
      if (allowNoYield) {
        return {
          addedClips,
          noYield: true,
          playlist,
          providerRuns,
          runs: runsPayload.runs,
          status: currentStatus,
        };
      }

      throw new Error(
        `${providerId} did not reach playlist: ${JSON.stringify(lastSnapshot)}`,
      );
    }

    await delay(args.pollMs);
  }

  if (allowNoYield) {
    await cancelActiveSetRuns(port, token, lastRuns);
    const refreshedRuns = await curatorRuns(port, token).catch(() => ({
      runs: lastRuns,
    }));
    const currentStatus = lastStatus ?? (await status(port, token));
    return {
      addedClips: [],
      noYield: true,
      playlist: currentStatus.playerState?.playlist ?? [],
      providerRuns: relatedProviderRuns(refreshedRuns.runs, initialRunId),
      runs: refreshedRuns.runs,
      status: currentStatus,
    };
  }

  throw new Error(
    `${providerId} proof timed out: ${JSON.stringify(lastSnapshot)}`,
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
      // The Electron app is still starting.
    }
    await delay(250);
  }

  throw new Error("remote server did not become ready");
}

async function startCuratorRun(port, token, payload) {
  const response = await fetchWithTimeout(
    remoteUrl(port, token, "/api/curator/runs"),
    {
      body: JSON.stringify(payload),
      headers: { "content-type": "application/json" },
      method: "POST",
    },
  );
  const json = await response.json();

  if (!response.ok || json.ok === false || !json.run?.id) {
    throw new Error(
      `curator start failed (${response.status}): ${JSON.stringify(json)}`,
    );
  }

  return json;
}

async function cancelCuratorRun(port, token, runId) {
  const response = await fetchWithTimeout(
    remoteUrl(port, token, `/api/curator/runs/${runId}/cancel`),
    { method: "POST" },
  );
  const json = await response.json();

  if (!response.ok || json.ok === false) {
    throw new Error(
      `curator cancel failed (${response.status}): ${JSON.stringify(json)}`,
    );
  }

  return json;
}

async function cancelActiveSetRuns(port, token, runs) {
  const activeRuns = activeSetRuns(runs);

  await Promise.all(
    activeRuns.map((run) =>
      cancelCuratorRun(port, token, run.id).catch(() => undefined),
    ),
  );
}

async function curatorRuns(port, token) {
  const response = await fetchWithTimeout(
    remoteUrl(port, token, "/api/curator/runs"),
  );
  const json = await response.json();

  if (!response.ok || json.ok === false || !Array.isArray(json.runs)) {
    throw new Error(`curator runs failed (${response.status})`);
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
  return await fetchWithTimeoutBase(url, options, args.fetchTimeoutMs);
}

function relatedProviderRuns(runs, initialRunId) {
  const relatedIds = new Set([initialRunId]);
  let changed = true;

  while (changed) {
    changed = false;
    for (const run of runs) {
      if (
        run.operationParentId &&
        relatedIds.has(run.operationParentId) &&
        !relatedIds.has(run.id)
      ) {
        relatedIds.add(run.id);
        changed = true;
      }
    }
  }

  return runs
    .filter((run) => relatedIds.has(run.id))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

function activeSetRuns(runs) {
  return runs.filter(
    (run) =>
      run.status === "running" &&
      (run.operationScope === "set-autopilot" ||
        run.operationScope === "set-autopilot-continuation"),
  );
}

function readyAssetIds(run) {
  const summary = recordFromUnknown(run.summary);
  const ids = Array.isArray(summary?.ready_asset_ids)
    ? summary.ready_asset_ids
    : [];

  return ids.map(String).filter(Boolean);
}

function mergedCandidateStatusCounts(runs) {
  const counts = {};

  for (const run of runs) {
    const summary = recordFromUnknown(run.summary);
    const statusCounts = recordFromUnknown(summary?.candidate_status_counts);

    for (const [status, count] of Object.entries(statusCounts ?? {})) {
      const value = Number(count);
      counts[status] =
        (counts[status] ?? 0) + (Number.isFinite(value) ? value : 0);
    }
  }

  return counts;
}

function mergedProviderErrors(runs) {
  const errors = {};

  for (const run of runs) {
    const summary = recordFromUnknown(run.summary);
    const providerErrors = recordFromUnknown(summary?.provider_errors);

    Object.assign(errors, providerErrors ?? {});

    if (run.status === "error" && run.error) {
      errors[run.id] = run.error;
    }
  }

  return errors;
}

function recordFromUnknown(value) {
  return value && typeof value === "object" ? value : null;
}

function summarizeStatus(payload) {
  const playlist = payload?.playerState?.playlist ?? [];

  return {
    duplicateAssetIds: duplicateAssetIds(playlist),
    outputOpen: Boolean(payload?.playerState?.outputOpen),
    playlistCount: playlist.length,
    providers: providerIds(playlist),
    selectedClipId: payload?.playerState?.selectedClipId ?? null,
  };
}

function assertReport(report) {
  const missingProviders = args.providers.filter(
    (providerId) => !report.providerCoverage.includes(providerId),
  );
  const providerFailures = report.providers.filter(
    (provider) =>
      (!args.targetDurationSeconds && provider.addedClipIds.length === 0) ||
      (!args.targetDurationSeconds && provider.readyAssetIds.length === 0) ||
      provider.operationStatuses.some((run) => run.status === "error"),
  );

  if (
    !report.ok ||
    missingProviders.length > 0 ||
    providerFailures.length > 0 ||
    (args.targetDurationSeconds &&
      report.targetCoverageSeconds < args.targetDurationSeconds) ||
    report.duplicateAssetIds.length > 0 ||
    report.finalPlaylistCount < args.providers.length ||
    report.disk.sampleCount < 2 ||
    report.disk.minAvailableMb < report.disk.minFreeDiskMb ||
    report.disk.maxObservedGrowthMb > report.disk.maxDiskGrowthMb ||
    report.memory.sampleCount < 2 ||
    report.memory.peakRendererRssMb > report.memory.maxRendererRssMb ||
    report.memory.peakRssMb > report.memory.maxRssMb ||
    report.runtimeProcessCleanup.before.length > 0 ||
    report.runtimeProcessCleanup.afterKill.length > 0
  ) {
    throw new Error("set autopilot network smoke failed", {
      cause: {
        missingProviders,
        providerFailures,
        report,
      },
    });
  }
}

function requestSummary() {
  return {
    cacheQuotaMb: args.cacheQuotaMb,
    dataMode: runtimeProvided ? "resume" : "fresh",
    jointProviders: args.jointProviders,
    keepData: args.keepData,
    longrunTimeoutMs: args.longrunTimeoutMs,
    maxDiskGrowthMb: args.maxDiskGrowthMb,
    maxRendererRssMb: args.maxRendererRssMb,
    maxRssMb: args.maxRssMb,
    maxSteps: args.maxSteps,
    maxStepsConfigured: args.maxStepsConfigured,
    minFreeDiskMb: args.minFreeDiskMb,
    progressJsonl: args.progressJsonl || null,
    providers: args.providers,
    reportJson: args.reportJson || null,
    secondsPerProvider: args.secondsPerProvider,
    startStockPage: args.startStockPage || null,
    targetDurationSeconds: args.targetDurationSeconds,
  };
}

async function prepareOutputFiles(parsed) {
  if (parsed.progressJsonl) {
    await fs.mkdir(path.dirname(parsed.progressJsonl), { recursive: true });
    await writePrivateFile(parsed.progressJsonl, "");
  }

  if (parsed.reportJson) {
    await fs.mkdir(path.dirname(parsed.reportJson), { recursive: true });
  }
}

async function writeProgress(event, payload = {}) {
  if (!args.progressJsonl) {
    return;
  }

  await fs.appendFile(
    args.progressJsonl,
    `${JSON.stringify({
      at: new Date().toISOString(),
      event,
      payload,
    })}\n`,
  );
}

async function writeReport(report) {
  if (!args.reportJson) return;

  await writePrivateJsonFile(args.reportJson, report);
}

function redactEphemeralSecrets(text) {
  return String(text)
    .replaceAll(token, "[remote-token]")
    .replace(/([?&]token=)[^&\s"']+/g, "$1[remote-token]");
}

function throwIfAborted() {
  if (abortReason) {
    throw new Error(abortReason);
  }

  if (childClosed) {
    throw new Error("electron app exited unexpectedly");
  }
}

function diskLimits() {
  return {
    maxDiskGrowthMb: args.maxDiskGrowthMb,
    minFreeDiskMb: args.minFreeDiskMb,
  };
}

function memoryLimits() {
  return {
    maxRendererRssMb: args.maxRendererRssMb,
    maxRssMb: args.maxRssMb,
  };
}

async function sampleRuntimeResources() {
  await Promise.all([
    sampleMemory(child.pid, memorySamples, memoryLimits()),
    sampleDiskSpace(runtimeRoot, diskSamples, diskLimits()),
  ]);
}

async function cleanupRuntimeProcesses() {
  return await cleanupProcessesByCommandFragment(runtimeRoot);
}

function requestSignalShutdown(signal) {
  if (signalShutdownStarted) {
    return;
  }

  signalShutdownStarted = true;
  receivedSignal = signal;
  abortReason ||= `received ${signal}`;
  clearInterval(resourceTimer);
  killProcessTree(child.pid, "SIGTERM");
}
