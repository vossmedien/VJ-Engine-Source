#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const { createInitialPlayerState } = require("../dist-electron/playerState.js");
const {
  syncLibraryPlaylist,
} = require("../dist-electron/libraryPlaylistSync.js");
const {
  curatorCompletionSyncOptions,
  nextAutopilotCuratorRequest,
} = require("../dist-electron/curatorPlaylistSync.js");
const {
  setAutopilotTargetReached,
} = require("../dist-electron/setAutopilotSession.js");
const {
  playlistPlaybackCoverageSeconds,
} = require("../dist-electron/playlistCoverage.js");

const SOURCE_PROVIDERS = [
  "local-folder",
  "upload",
  "youtube",
  "pexels",
  "pixabay",
];
const AI_PROVIDER = "ai-google";
const SLOT_SECONDS = 45;
const MAX_ATTEMPTS = 220;

const scenarios = [
  runLongSetScenario({
    includeAiRefill: false,
    minutes: 120,
    name: "120-minute source set",
  }),
  runLongSetScenario({
    includeAiRefill: true,
    minutes: 180,
    name: "180-minute source plus AI set",
  }),
];
const abortProbe = runAbortProbe();
const providerGateProbe = runProviderGateProbe();

console.log(
  JSON.stringify(
    { abortProbe, ok: true, providerGateProbe, scenarios },
    null,
    2,
  ),
);

function runLongSetScenario({ includeAiRefill, minutes, name }) {
  const targetDurationSeconds = minutes * 60;
  const targetCount = Math.ceil(targetDurationSeconds / SLOT_SECONDS);
  const providerCounts = emptyProviderCounts(includeAiRefill);
  const duplicateCandidateAssetIds = [];
  const progress = [];
  let state = createInitialPlayerState([]);
  let knownClipIds = new Set();
  let libraryClips = [];
  let request = initialSetRequest({
    includeAiRefill,
    targetCount,
    targetDurationSeconds,
  });
  let generatedIndex = 0;
  let continuationCount = 0;
  let previousCoverageSeconds = 0;
  let attempt = 0;

  while (attempt < MAX_ATTEMPTS) {
    const beforeClipIds = new Set(state.playlist.map((clip) => clip.id));
    const batch = generateCandidateBatch({
      attempt,
      includeAiRefill,
      libraryClips,
      request,
      setMinutes: minutes,
      startIndex: generatedIndex,
    });
    generatedIndex += batch.newClips.length;
    duplicateCandidateAssetIds.push(...batch.duplicateAssetIds);
    libraryClips = [...libraryClips, ...batch.clips];

    const syncOptions = curatorCompletionSyncOptions(request);
    const result = syncLibraryPlaylist({
      knownClipIds,
      libraryClips,
      libraryStatus: state.controls.libraryStatus,
      mode: syncOptions.mode,
      state,
      targetCount: syncOptions.targetCount,
      targetDurationSeconds: syncOptions.targetDurationSeconds,
    });
    state = result.state;
    knownClipIds = result.knownClipIds;

    const appendedClips = state.playlist.filter(
      (clip) => !beforeClipIds.has(clip.id),
    );
    const coverageSeconds = playlistCoverageSeconds(state);
    assertNoDuplicatePlaylistAssets(state.playlist);
    assert(
      coverageSeconds >= previousCoverageSeconds,
      `${name}: playlist coverage regressed`,
    );
    previousCoverageSeconds = coverageSeconds;

    for (const clip of appendedClips) {
      providerCounts[clip.providerId] =
        (providerCounts[clip.providerId] ?? 0) + 1;
    }

    progress.push({
      appendedClipCount: appendedClips.length,
      attempt,
      coverageSeconds,
      missingSeconds: Math.max(0, targetDurationSeconds - coverageSeconds),
      operationScope: request.sourceMetadata?.operation_scope,
      playlistCount: state.playlist.length,
      providerIds: uniqueProviderIds(appendedClips),
      requestedBatchTargetCount: request.targetCount,
    });

    if (setAutopilotTargetReached(state, request)) {
      break;
    }

    assert(
      appendedClips.length > 0,
      `${name}: underfilled attempt appended no clips`,
    );

    const completedRun = completedCuratorRun({
      attempt,
      batch,
      request,
    });
    const nextRequest = nextAutopilotCuratorRequest(
      state,
      request,
      completedRun,
    );
    assert(nextRequest, `${name}: missing continuation request`);
    assert.equal(
      nextRequest.sourceMetadata?.operation_scope,
      "set-autopilot-continuation",
      `${name}: continuation scope missing`,
    );
    assertRecentAssetsExcluded({
      appendedClips,
      nextRequest,
      scenarioName: name,
    });
    request = nextRequest;
    continuationCount += 1;
    attempt += 1;
  }

  assert(
    setAutopilotTargetReached(state, request),
    `${name}: target duration was not reached`,
  );
  assert.equal(
    duplicateCandidateAssetIds.some((assetId) =>
      state.playlist.some((clip) => clip.assetId === assetId),
    ),
    true,
    `${name}: duplicate candidates were not exercised`,
  );
  assertRequiredProviders(providerCounts, includeAiRefill, name);

  return {
    continuationCount,
    duplicateCandidateCount: duplicateCandidateAssetIds.length,
    finalCoverageSeconds: playlistCoverageSeconds(state),
    finalPlaylistCount: state.playlist.length,
    name,
    progress,
    providerCounts,
    targetDurationSeconds,
    targetReached: true,
  };
}

function runAbortProbe() {
  const targetDurationSeconds = 120 * 60;
  let state = createInitialPlayerState([]);
  let knownClipIds = new Set();
  let libraryClips = [];
  let request = initialSetRequest({
    includeAiRefill: false,
    targetCount: Math.ceil(targetDurationSeconds / SLOT_SECONDS),
    targetDurationSeconds,
  });
  let lastBatch = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    lastBatch = generateCandidateBatch({
      attempt,
      includeAiRefill: false,
      libraryClips,
      request,
      setMinutes: 120,
      startIndex: attempt * 24,
    });
    libraryClips = [...libraryClips, ...lastBatch.clips];
    const syncOptions = curatorCompletionSyncOptions(request);
    const result = syncLibraryPlaylist({
      knownClipIds,
      libraryClips,
      libraryStatus: state.controls.libraryStatus,
      mode: syncOptions.mode,
      state,
      targetCount: syncOptions.targetCount,
      targetDurationSeconds: syncOptions.targetDurationSeconds,
    });
    state = result.state;
    knownClipIds = result.knownClipIds;

    const nextRequest = nextAutopilotCuratorRequest(
      state,
      request,
      completedCuratorRun({ attempt, batch: lastBatch, request }),
    );
    assert(nextRequest, "abort probe should be resumable before cancellation");
    request = nextRequest;
  }

  const cancelledContinuation = nextAutopilotCuratorRequest(state, request, {
    ...completedCuratorRun({ attempt: 2, batch: lastBatch, request }),
    status: "cancelled",
  });

  assert.equal(cancelledContinuation, null);
  assert.equal(setAutopilotTargetReached(state, request), false);

  return {
    continuationAfterCancel: cancelledContinuation,
    coverageSeconds: playlistCoverageSeconds(state),
    ok: true,
    playlistCount: state.playlist.length,
    targetDurationSeconds,
  };
}

function runProviderGateProbe() {
  const state = createInitialPlayerState([
    {
      assetDurationSeconds: 900,
      assetId: "provider-gate-seed",
      durationSeconds: 900,
      id: "provider-gate-seed",
      providerId: "youtube",
      source: "provider",
      src: "media://youtube/provider-gate-seed",
      title: "Provider gate seed clip",
    },
  ]);
  const request = initialSetRequest({
    includeAiRefill: false,
    targetCount: 160,
    targetDurationSeconds: 120 * 60,
  });
  const nextRequest = nextAutopilotCuratorRequest(state, request, {
    completedAt: new Date(0).toISOString(),
    createdAt: new Date(0).toISOString(),
    id: "curator_provider_gate",
    providers: request.providers ?? [],
    status: "completed",
    style: request.style ?? "",
    summary: {
      provider_errors: {
        pexels: "PEXELS_API_KEY is not configured.",
        pixabay: "HTTP Error 429: Too Many Requests",
        "youtube:N6tXckDNgf0":
          "ERROR: Sign in to confirm you’re not a bot. Use --cookies-from-browser.",
      },
    },
  });

  assert(
    nextRequest,
    "provider gate probe should continue with local fallback",
  );
  assert.deepEqual(nextRequest.providers, ["local-folder", "upload"]);
  assert.deepEqual(nextRequest.sourceMetadata?.autopilot_provider_blocked_ids, [
    "pexels",
    "pixabay",
    "youtube",
  ]);

  return {
    blockedProviderIds:
      nextRequest.sourceMetadata.autopilot_provider_blocked_ids,
    nextProviders: nextRequest.providers,
    ok: true,
  };
}

function initialSetRequest({
  includeAiRefill,
  targetCount,
  targetDurationSeconds,
}) {
  return {
    maxDownloads: 24,
    minDurationSeconds: 12,
    perQueryLimit: 8,
    providers: SOURCE_PROVIDERS,
    sourceMetadata: {
      autopilot_ai_budget_baseline_usd: 0,
      autopilot_ai_budget_usd: includeAiRefill ? 2 : 0,
      autopilot_ai_refill_enabled: includeAiRefill,
      autopilot_target_count: targetCount,
      operation_scope: "set-autopilot",
      operation_title: "Set autopilot",
    },
    style: "techno crowd dancer footage",
    targetCount,
    targetDurationSeconds,
    timeoutSeconds: 900,
  };
}

function generateCandidateBatch({
  attempt,
  includeAiRefill,
  libraryClips,
  request,
  setMinutes,
  startIndex,
}) {
  const requestedCount = positiveInteger(request.targetCount) ?? 24;
  const maxDownloads = positiveInteger(request.maxDownloads) ?? 24;
  const batchCount = Math.max(1, Math.min(requestedCount, maxDownloads));
  const providers = providerRotation(
    request.providers,
    includeAiRefill,
    attempt,
  );
  const newClips = Array.from({ length: batchCount }, (_, index) => {
    const providerId = providers[(startIndex + index) % providers.length];
    const serial = startIndex + index;

    return {
      assetDurationSeconds: 16 + (serial % 8),
      assetId: `${providerId}-asset-${setMinutes}-${serial}`,
      durationSeconds: 16 + (serial % 8),
      id: `${providerId}-clip-${setMinutes}-${serial}`,
      providerId,
      segmentMotion: 0.18 + (serial % 5) * 0.03,
      source: "provider",
      src: `media://${providerId}/${setMinutes}/${serial}`,
      tags: ["party", "crowd", "dance", "moving"],
      title: `${providerId} moving party clip ${setMinutes}-${serial}`,
    };
  });
  const duplicate = libraryClips[0]
    ? {
        ...libraryClips[0],
        id: `duplicate-${attempt}-${libraryClips[0].id}`,
      }
    : null;

  return {
    clips: duplicate ? [duplicate, ...newClips] : newClips,
    duplicateAssetIds: duplicate?.assetId ? [duplicate.assetId] : [],
    newClips,
  };
}

function providerRotation(providers, includeAiRefill, attempt) {
  const selected = SOURCE_PROVIDERS.filter((provider) =>
    providers?.includes(provider),
  );
  const rotation = selected.length ? selected : SOURCE_PROVIDERS;

  return includeAiRefill && attempt >= 2
    ? [...rotation, AI_PROVIDER]
    : rotation;
}

function completedCuratorRun({ attempt, batch, request }) {
  return {
    completedAt: new Date(0).toISOString(),
    createdAt: new Date(0).toISOString(),
    id: `curator_smoke_${attempt}`,
    providers: request.providers ?? [],
    status: "completed",
    style: request.style ?? "",
    summary: {
      candidate_status_counts: {
        duplicate: batch.duplicateAssetIds.length,
        ready: batch.newClips.length,
      },
      candidates_seen: batch.clips.length,
      candidates_selected: batch.newClips.length,
      downloads_attempted: batch.newClips.length,
      ready_asset_ids: batch.newClips.map((clip) => clip.assetId),
      ready_assets: batch.newClips.length,
    },
  };
}

function playlistCoverageSeconds(state) {
  return playlistPlaybackCoverageSeconds(state.playlist, {
    maxClipLoops: state.visual.settings.maxClipLoops,
  });
}

function assertNoDuplicatePlaylistAssets(playlist) {
  const assetIds = playlist
    .map((clip) => clip.assetId)
    .filter((assetId) => typeof assetId === "string" && assetId.length > 0);
  assert.equal(
    new Set(assetIds).size,
    assetIds.length,
    "playlist contains duplicate assets",
  );
}

function assertRecentAssetsExcluded({
  appendedClips,
  nextRequest,
  scenarioName,
}) {
  const excludedAssetIds = nextRequest.sourceMetadata?.excluded_asset_ids;
  assert(
    Array.isArray(excludedAssetIds),
    `${scenarioName}: continuation does not expose excluded assets`,
  );

  for (const clip of appendedClips.slice(-5)) {
    assert(
      excludedAssetIds.includes(clip.assetId),
      `${scenarioName}: recent playlist asset missing from exclusion list`,
    );
  }
}

function assertRequiredProviders(
  providerCounts,
  includeAiRefill,
  scenarioName,
) {
  const requiredProviders = includeAiRefill
    ? [...SOURCE_PROVIDERS, AI_PROVIDER]
    : SOURCE_PROVIDERS;

  for (const providerId of requiredProviders) {
    assert(
      providerCounts[providerId] > 0,
      `${scenarioName}: ${providerId} did not reach playlist`,
    );
  }
}

function emptyProviderCounts(includeAiRefill) {
  return Object.fromEntries(
    (includeAiRefill
      ? [...SOURCE_PROVIDERS, AI_PROVIDER]
      : SOURCE_PROVIDERS
    ).map((providerId) => [providerId, 0]),
  );
}

function uniqueProviderIds(clips) {
  return [...new Set(clips.map((clip) => clip.providerId).filter(Boolean))];
}

function positiveInteger(value) {
  const candidate = Number(value);

  return Number.isFinite(candidate) && candidate > 0
    ? Math.floor(candidate)
    : null;
}
