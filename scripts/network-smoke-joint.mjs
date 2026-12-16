import {
  delay,
  duplicateAssetIds,
  playlistCoverageSeconds,
  providerIds,
  summarizeDisk,
  summarizeMemory,
} from "./network-smoke-helpers.mjs";

export async function waitForJointProviderProof(options) {
  const startedAt = Date.now();
  let lastPlaylistCount = -1;
  let lastProgressAt = 0;
  let lastRuns = [];
  const relatedRunHistory = new Map();

  while (Date.now() - startedAt < options.args.longrunTimeoutMs) {
    options.throwIfAborted();
    const [currentStatus, runsPayload] = await Promise.all([
      options.getStatus(),
      options.getRuns(),
    ]);
    const playlist = currentStatus.playerState?.playlist ?? [];
    const providerRuns = rememberRelatedProviderRuns(
      relatedRunHistory,
      runsPayload.runs,
      options.initialRunId,
    );
    const activeRuns = options.activeSetRuns(runsPayload.runs);
    const duplicates = duplicateAssetIds(playlist);
    const coverageSeconds = playlistCoverageSeconds(
      playlist,
      currentStatus.playerState,
    );
    const now = Date.now();
    lastRuns = runsPayload.runs;
    options.onSnapshot(currentStatus, runsPayload.runs);

    if (duplicates.length > 0) {
      throw new Error(`joint network fill created duplicates: ${duplicates}`);
    }

    if (
      playlist.length !== lastPlaylistCount ||
      now - lastProgressAt >= 15_000
    ) {
      lastPlaylistCount = playlist.length;
      lastProgressAt = now;
      const latestSettledRun = providerRuns
        .filter((run) => run.status !== "running")
        .map(summarizeJointRun)
        .at(-1);
      await options.writeProgress("joint-progress", {
        activeRuns: activeRuns.map((run) => ({
          attempt: run.operationAttempt ?? null,
          blockReason: run.operationBlockReason ?? null,
          id: run.id,
          providers: run.providers,
          stalledAttempts: run.operationStalledAttempts ?? null,
          workerExitCode: run.workerExitCode ?? null,
          workerExitSignal: run.workerExitSignal ?? null,
          workerTimeoutMs: run.workerTimeoutMs ?? null,
        })),
        coverageSeconds,
        disk: summarizeDisk(options.diskSamples, options.diskLimits),
        memory: summarizeMemory(options.memorySamples, {
          maxRendererRssMb: options.args.maxRendererRssMb,
          maxRssMb: options.args.maxRssMb,
        }),
        latestSettledRun: latestSettledRun ?? null,
        playlistCount: playlist.length,
        providers: providerIds(playlist),
      });
    }

    if (
      coverageSeconds >= options.args.targetDurationSeconds &&
      activeRuns.length === 0
    ) {
      return {
        addedClips: playlist.filter(
          (clip) => !options.beforeAssetIds.has(clip.assetId ?? clip.id),
        ),
        coverageSeconds,
        playlist,
        providerRuns,
        runs: runsPayload.runs,
        status: currentStatus,
      };
    }

    const settled =
      providerRuns.length > 0 &&
      providerRuns.every((run) => run.status !== "running");
    if (settled && activeRuns.length === 0) {
      throw new Error("joint network fill stopped before target coverage", {
        cause: {
          coverageSeconds,
          playlistCount: playlist.length,
          providers: providerIds(playlist),
          targetDurationSeconds: options.args.targetDurationSeconds,
        },
      });
    }

    await delay(options.args.pollMs);
  }

  await options.cancelActiveRuns(lastRuns);
  throw new Error(
    `joint network fill timed out after ${options.args.longrunTimeoutMs}ms`,
  );
}

export function summarizeJointRun(run) {
  const summary = recordFromUnknown(run?.summary);
  const candidateStatusCounts = numericRecord(
    recordFromUnknown(summary?.candidate_status_counts),
  );

  return {
    attempt: run?.operationAttempt ?? null,
    batchTargetCount: run?.operationBatchTargetCount ?? null,
    blockReason: run?.operationBlockReason ?? null,
    candidateStatusCounts,
    candidatesSeen: finiteNumber(summary?.candidates_seen),
    candidatesSelected: finiteNumber(summary?.candidates_selected),
    downloadsAttempted: finiteNumber(summary?.downloads_attempted),
    id: run?.id ?? null,
    missingDurationSeconds: run?.operationMissingDurationSeconds ?? null,
    providers: Array.isArray(run?.providers) ? run.providers : [],
    readyAssetCount: Array.isArray(summary?.ready_asset_ids)
      ? summary.ready_asset_ids.length
      : 0,
    stalledAttempts: run?.operationStalledAttempts ?? null,
    status: run?.status ?? null,
  };
}

function recordFromUnknown(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return null;
  }

  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function numericRecord(value) {
  return Object.fromEntries(
    Object.entries(value ?? {}).flatMap(([key, rawValue]) => {
      const value = Number(rawValue);
      return key && Number.isFinite(value) ? [[key, value]] : [];
    }),
  );
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export function rememberRelatedProviderRuns(history, runs, initialRunId) {
  const relatedIds = new Set([initialRunId, ...history.keys()]);
  let changed = true;

  while (changed) {
    changed = false;
    for (const run of runs) {
      if (
        (relatedIds.has(run.id) || relatedIds.has(run.operationParentId)) &&
        !relatedIds.has(run.id)
      ) {
        relatedIds.add(run.id);
        changed = true;
      }
    }
  }

  for (const run of runs) {
    if (relatedIds.has(run.id)) {
      history.set(run.id, run);
    }
  }

  return [...history.values()].sort((left, right) =>
    left.createdAt.localeCompare(right.createdAt),
  );
}
