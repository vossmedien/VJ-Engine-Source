#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { electronLaunchArgs, root, run } from "./run-command.mjs";
import { resolveNativeCommand } from "./native-tool-command.mjs";
import { killProcessTree } from "./process-guard.mjs";
import {
  createTailBuffer,
  delay,
  fetchWithTimeout as fetchWithTimeoutBase,
  postJsonWithTimeout,
  randomSuffix,
  remoteUrl,
  reserveLoopbackPort,
  sampleMemory,
  shutdownChild,
  summarizeMemory,
  waitForProcessClose,
} from "./network-smoke-helpers.mjs";

const SOURCE_VARIANTS = [
  {
    input:
      "mandelbrot=size=640x360:rate=30:start_x=-0.743644:start_y=-0.131826:start_scale=3:end_scale=0.3",
    name: "techno-crowd-dancer-fractal-a",
    videoFilter: "format=yuv420p",
  },
  {
    input:
      "mandelbrot=size=640x360:rate=30:start_x=-0.1:start_y=0.65:start_scale=2.2:end_scale=0.2:morphamp=0.2",
    name: "warehouse-rave-crowd-fractal-b",
    videoFilter: "format=yuv420p",
  },
  {
    input:
      "mandelbrot=size=640x360:rate=30:start_x=-1.25:start_y=0.02:start_scale=2.8:end_scale=0.4:outer=3:inner=2",
    name: "nightclub-dancer-fractal-c",
    videoFilter: "format=yuv420p",
  },
  {
    input: "life=s=640x360:rate=30:ratio=0.45:mold=10:seed=10",
    name: "dance-floor-crowd-life-a",
    videoFilter: "eq=brightness=0.18:saturation=2,format=yuv420p",
  },
  {
    input: "life=s=640x360:rate=30:ratio=0.52:mold=6:seed=22",
    name: "club-crowd-life-b",
    videoFilter: "eq=brightness=0.22:saturation=2,format=yuv420p",
  },
];
const DEFAULT_STYLE = "techno crowd dancer footage";
const ffmpegCommand = resolveNativeCommand("ffmpeg");

const args = parseArgs(process.argv.slice(2));
const runtimeRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-set-autopilot-runtime-"),
);
const appPort = await reserveLoopbackPort();
const token = `set-autopilot-runtime-${randomSuffix()}`;
const memorySamples = [];
let abortReason = "";
let childClosed = false;

const fetchWithTimeout = (url, options = {}) =>
  fetchWithTimeoutBase(url, options, args.fetchTimeoutMs);

const localSourcePaths = await seedLocalSources(
  runtimeRoot,
  args.sourceClipCount,
);
await ingestLocalSources(runtimeRoot, localSourcePaths);
const uploadSourcePath = await seedUploadSource(runtimeRoot);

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
  await postJsonWithTimeout(
    fetchWithTimeout,
    remoteUrl(appPort, token, "/api/remote/command"),
    { command: "refresh-library" },
    "remote command",
  );
  const localLibrary = await waitForLocalLibraryReady(
    appPort,
    token,
    args.sourceClipCount,
  );
  await postJsonWithTimeout(
    fetchWithTimeout,
    remoteUrl(appPort, token, "/api/remote/command"),
    { command: "reset-session" },
    "reset session command",
  );
  const upload = await uploadReadyAsset(appPort, token, uploadSourcePath);
  const uploadPlaylistStatus = await waitForPlaylistProvider(
    appPort,
    token,
    "uploads",
  );
  const initialStatus = await status(appPort, token);
  const started = await startCuratorRun(appPort, token, setAutopilotRequest());
  const completion = await waitForAutopilotCompletion(
    appPort,
    token,
    started.run.id,
  );

  const cancelProbe = args.skipCancel
    ? null
    : await runCancelProbe(appPort, token);

  const finalStatus = await status(appPort, token);
  const closeResult = await shutdownChild(child, closePromise);
  clearInterval(memoryTimer);

  const report = {
    ok: true,
    cancel: cancelProbe ?? { skipped: true },
    completion: {
      completedContinuationCount: completion.completedContinuationRuns.length,
      coverageSeconds: completion.coverageSeconds,
      duplicateAssetIds: duplicateAssetIds(completion.playlist),
      finalPlaylistCount: completion.playlist.length,
      initialPlaylistCount: initialStatus.playerState?.playlist?.length ?? 0,
      initialRunId: started.run.id,
      providerIds: providerIds(completion.playlist),
      runStatuses: completion.setRuns.map((run) => ({
        id: run.id,
        operationScope: run.operationScope ?? null,
        status: run.status,
      })),
      targetDurationSeconds: args.targetDurationSeconds,
      targetReached: completion.coverageSeconds >= args.targetDurationSeconds,
    },
    fixtureProfile: args.fastFixtures
      ? "fast-moving-long-set"
      : "default-moving",
    memory: summarizeMemory(memorySamples, args.maxRssMb),
    localLibrary,
    request: {
      clipDurationSeconds: args.clipDurationSeconds,
      maxDownloads: args.maxDownloads,
      perQueryLimit: args.perQueryLimit,
      targetCount: args.targetCount,
      targetDurationSeconds: args.targetDurationSeconds,
    },
    remotePort: appPort,
    shutdown: closeResult,
    sourceClipCount: args.sourceClipCount,
    runtimeRoot: args.keepData ? runtimeRoot : "[temp-deleted]",
    outputOpenAfterSmoke: Boolean(finalStatus.playerState?.outputOpen),
    upload: {
      assetId: upload.assetId,
      fileId: upload.fileId,
      playlistCountAfterUpload:
        uploadPlaylistStatus.playerState.playlist.length,
      playlistVisible: playlistHasProvider(
        uploadPlaylistStatus.playerState.playlist,
        "uploads",
      ),
      sessionId: upload.sessionId,
    },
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
        runtimeRoot: args.keepData ? runtimeRoot : "[temp-deleted]",
        memory: summarizeMemory(memorySamples, args.maxRssMb),
        outputTail: outputTail.value(),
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

async function runCancelProbe(port, token) {
  const cancelStarted = await startCuratorRun(
    port,
    token,
    setAutopilotRequest({
      maxDownloads: args.cancelMaxDownloads,
      operationTitle: "Set autopilot cancel runtime smoke",
      targetCount: args.cancelTargetCount,
      targetDurationSeconds: args.cancelTargetDurationSeconds,
    }),
  );
  await delay(args.cancelDelayMs);
  const cancelled = await cancelCuratorRun(port, token, cancelStarted.run.id);
  const cancelResult = await waitForRunStatus(
    port,
    token,
    cancelStarted.run.id,
    "cancelled",
  );

  return {
    activeSetRunsAfterCancel: activeSetRuns(cancelResult.runs).length,
    cancelledRunId: cancelStarted.run.id,
    endpointStatus: cancelled.run?.status ?? null,
    finalStatus: cancelResult.run.status,
    skipped: false,
  };
}

function setAutopilotRequest(overrides = {}) {
  const targetCount = overrides.targetCount ?? args.targetCount;
  const targetDurationSeconds =
    overrides.targetDurationSeconds ?? args.targetDurationSeconds;

  return {
    maxDownloads: overrides.maxDownloads ?? args.maxDownloads,
    maxDurationSeconds: 90,
    minDurationSeconds: args.minDurationSeconds,
    minQualityScore: 0,
    perQueryLimit: args.perQueryLimit,
    providers: ["local-folder"],
    rejectTags: [],
    sourceMetadata: {
      autopilot_ai_budget_baseline_usd: 0,
      autopilot_ai_budget_usd: 0,
      autopilot_ai_refill_enabled: false,
      autopilot_runtime_minutes: Math.max(
        1,
        Math.ceil(targetDurationSeconds / 60),
      ),
      autopilot_target_count: targetCount,
      autopilot_target_duration_seconds: targetDurationSeconds,
      operation_scope: "set-autopilot",
      operation_title:
        overrides.operationTitle ?? "Set autopilot runtime smoke",
    },
    style: DEFAULT_STYLE,
    targetCount,
    targetDurationSeconds,
    timeoutSeconds: args.curatorTimeoutSeconds,
  };
}

async function seedLocalSources(runtimeRoot, clipCount) {
  const localRoot = path.join(runtimeRoot, "local");
  const sourcePaths = [];

  await fs.mkdir(localRoot, { recursive: true });

  for (let index = 0; index < clipCount; index += 1) {
    const variant = sourceVariant(index);
    const outputPath = path.join(
      localRoot,
      `${variant.name}-${String(index + 1).padStart(2, "0")}.mp4`,
    );
    await generateVideo(outputPath, index);
    sourcePaths.push(outputPath);
  }

  return sourcePaths;
}

async function ingestLocalSources(runtimeRoot, sourcePaths) {
  if (!sourcePaths.length) {
    return;
  }

  await run(
    "node",
    [
      "scripts/worker-cli.mjs",
      "-m",
      "vj_engine",
      "ingest",
      "--data-dir",
      runtimeRoot,
      "--provider",
      "local-folder",
      "--source-metadata-json",
      JSON.stringify({
        set_autopilot_runtime_smoke: true,
        source: "set-autopilot-runtime-smoke",
      }),
      "--json",
      ...sourcePaths,
    ],
    { stdio: "ignore", timeoutMs: 240_000 },
  );
}

async function seedUploadSource(runtimeRoot) {
  const uploadRoot = path.join(runtimeRoot, "upload-source");
  const variant = sourceVariant(SOURCE_VARIANTS.length - 1);

  if (!variant) {
    throw new Error("missing upload source variant");
  }

  await fs.mkdir(uploadRoot, { recursive: true });
  const uploadPath = path.join(uploadRoot, `${variant.name}-upload.mp4`);
  await generateVideo(uploadPath, SOURCE_VARIANTS.length - 1);
  return uploadPath;
}

function generateVideo(outputPath, index) {
  const variant = sourceVariant(index);
  const ffmpegArgs = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    variant.input,
  ];

  if (variant.videoFilter) {
    ffmpegArgs.push("-vf", variant.videoFilter);
  }

  ffmpegArgs.push(
    "-t",
    String(args.clipDurationSeconds),
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-crf",
    "30",
    outputPath,
  );

  return run(ffmpegCommand, ffmpegArgs, {
    stdio: "ignore",
    timeoutMs: 120_000,
  });
}

function sourceVariant(index) {
  if (!args.fastFixtures) {
    return SOURCE_VARIANTS[index % SOURCE_VARIANTS.length];
  }

  const base = SOURCE_VARIANTS[index % SOURCE_VARIANTS.length];
  const input = base.input.replace(/seed=\d+/u, `seed=${1000 + index}`);

  return {
    input,
    name: `${base.name}-longset-${String(index + 1).padStart(3, "0")}`,
    videoFilter: variedVideoFilter(base.videoFilter, index),
  };
}

function variedVideoFilter(filter, index) {
  const hue = `hue=h=${(index * 23) % 360}:s=1.12`;

  if (!filter) {
    return `${hue},format=yuv420p`;
  }

  return filter.includes("format=yuv420p")
    ? filter.replace("format=yuv420p", `${hue},format=yuv420p`)
    : `${filter},${hue},format=yuv420p`;
}

async function waitForAutopilotCompletion(port, token, initialRunId) {
  const startedAt = Date.now();
  let lastSnapshot = null;

  while (Date.now() - startedAt < args.autopilotTimeoutMs) {
    throwIfAborted();
    const [currentStatus, runsPayload] = await Promise.all([
      status(port, token),
      curatorRuns(port, token),
    ]);
    const playlist = currentStatus.playerState?.playlist ?? [];
    const setRuns = setAutopilotRuns(runsPayload.runs);
    const initialRun = setRuns.find((run) => run.id === initialRunId);
    const completedContinuationRuns = setRuns.filter(
      (run) =>
        run.operationScope === "set-autopilot-continuation" &&
        run.status === "completed",
    );
    const coverageSeconds = playlistCoverageSeconds(
      playlist,
      currentStatus.playerState,
    );
    lastSnapshot = {
      coverageSeconds,
      playlistCount: playlist.length,
      runStatuses: setRuns.map((run) => [
        run.id,
        run.operationScope,
        run.status,
      ]),
    };

    if (
      initialRun?.status === "completed" &&
      activeSetRuns(setRuns).length === 0 &&
      coverageSeconds >= args.targetDurationSeconds &&
      playlistHasProvider(playlist, "uploads") &&
      duplicateAssetIds(playlist).length === 0
    ) {
      return {
        completedContinuationRuns,
        coverageSeconds,
        playlist,
        setRuns,
      };
    }

    await delay(args.pollMs);
  }

  throw new Error(
    `set autopilot runtime target not reached: ${JSON.stringify(lastSnapshot)}`,
  );
}

async function waitForRunStatus(port, token, runId, expectedStatus) {
  const startedAt = Date.now();
  let lastRun = null;

  while (Date.now() - startedAt < args.cancelTimeoutMs) {
    throwIfAborted();
    const payload = await curatorRuns(port, token);
    lastRun = payload.runs.find((run) => run.id === runId) ?? null;

    if (lastRun?.status === expectedStatus) {
      return { run: lastRun, runs: payload.runs };
    }

    await delay(args.pollMs);
  }

  throw new Error(
    `run ${runId} did not become ${expectedStatus}: ${JSON.stringify(lastRun)}`,
  );
}

async function uploadReadyAsset(port, token, filePath) {
  const sessionPayload = await createUploadSession(port, token);
  const session = sessionPayload.session;

  if (!session?.id || !session.uploadToken) {
    throw new Error(
      `upload session missing token: ${JSON.stringify(sessionPayload)}`,
    );
  }

  const fileBuffer = await fs.readFile(filePath);
  const uploadUrl = remoteUrl(port, "", `/api/uploads/${session.id}/files`);
  uploadUrl.searchParams.delete("token");
  uploadUrl.searchParams.set("uploadToken", session.uploadToken);
  uploadUrl.searchParams.set("filename", path.basename(filePath));
  uploadUrl.searchParams.set("playNext", "1");

  const uploadResponse = await fetchWithTimeout(uploadUrl, {
    body: fileBuffer,
    headers: {
      "content-length": String(fileBuffer.byteLength),
      "content-type": "video/mp4",
    },
    method: "POST",
  });
  const uploadJson = await uploadResponse.json();

  if (!uploadResponse.ok || uploadJson.ok === false) {
    throw new Error(
      `upload failed (${uploadResponse.status}): ${JSON.stringify(uploadJson)}`,
    );
  }

  return await waitForUploadReady(port, session.id, session.uploadToken);
}

async function createUploadSession(port, token) {
  const response = await fetchWithTimeout(
    remoteUrl(port, token, "/api/uploads/sessions"),
    {
      body: "{}",
      headers: { "content-type": "application/json" },
      method: "POST",
    },
  );
  const json = await response.json();

  if (!response.ok || json.ok === false) {
    throw new Error(
      `upload session failed (${response.status}): ${JSON.stringify(json)}`,
    );
  }

  return json;
}

async function waitForUploadReady(port, sessionId, uploadToken) {
  const startedAt = Date.now();
  let lastSession = null;

  while (Date.now() - startedAt < args.uploadTimeoutMs) {
    throwIfAborted();
    const session = await uploadSessionStatus(port, sessionId, uploadToken);
    lastSession = session;
    const readyFile = session.files?.find((file) => file.status === "ready");
    const errorFile = session.files?.find((file) => file.status === "error");

    if (readyFile?.assetId) {
      return {
        assetId: readyFile.assetId,
        fileId: readyFile.id,
        sessionId,
      };
    }

    if (errorFile) {
      throw new Error(`upload ingest failed: ${JSON.stringify(errorFile)}`);
    }

    await delay(args.pollMs);
  }

  throw new Error(
    `upload did not become ready: ${JSON.stringify(lastSession)}`,
  );
}

async function uploadSessionStatus(port, sessionId, uploadToken) {
  const url = new URL(`http://127.0.0.1:${port}/api/uploads/${sessionId}`);
  url.searchParams.set("uploadToken", uploadToken);
  const response = await fetchWithTimeout(url);
  const json = await response.json();

  if (!response.ok || json.ok === false || !json.session) {
    throw new Error(
      `upload status failed (${response.status}): ${JSON.stringify(json)}`,
    );
  }

  return json.session;
}

async function waitForPlaylistProvider(port, token, providerId) {
  const startedAt = Date.now();
  let lastCount = 0;

  while (Date.now() - startedAt < args.uploadTimeoutMs) {
    throwIfAborted();
    const payload = await status(port, token);
    const playlist = payload.playerState?.playlist ?? [];
    lastCount = playlist.length;

    if (playlistHasProvider(playlist, providerId)) {
      return payload;
    }

    await delay(args.pollMs);
  }

  throw new Error(
    `playlist did not include provider ${providerId}; last count ${lastCount}`,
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

async function waitForLocalLibraryReady(port, token, minimumCount) {
  const startedAt = Date.now();
  let lastSnapshot = null;

  while (Date.now() - startedAt < args.uploadTimeoutMs) {
    throwIfAborted();
    const payload = await status(port, token);
    const libraryClips = Array.isArray(payload.libraryClips)
      ? payload.libraryClips
      : [];
    const localClips = libraryClips.filter(
      (clip) => clip.providerId === "local-folder",
    );
    lastSnapshot = {
      localClipCount: localClips.length,
      readyCount: Number(
        payload.playerState?.controls?.libraryStatus?.readyCount ?? 0,
      ),
      sampleTitles: localClips.slice(0, 5).map((clip) => clip.title ?? clip.id),
    };

    if (localClips.length >= minimumCount) {
      return lastSnapshot;
    }

    await delay(args.pollMs);
  }

  throw new Error(
    `local library did not become ready: ${JSON.stringify(lastSnapshot)}`,
  );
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

function setAutopilotRuns(runs) {
  return runs.filter(
    (run) =>
      run.operationScope === "set-autopilot" ||
      run.operationScope === "set-autopilot-continuation",
  );
}

function activeSetRuns(runs) {
  return setAutopilotRuns(runs).filter((run) => run.status === "running");
}

function playlistCoverageSeconds(playlist, playerState) {
  const maxClipLoops = Number(playerState?.visual?.settings?.maxClipLoops);
  const loops =
    Number.isFinite(maxClipLoops) && maxClipLoops > 0 ? maxClipLoops : 3;

  return playlist.reduce((total, clip) => {
    const duration = Number(clip.durationSeconds ?? clip.assetDurationSeconds);

    if (!Number.isFinite(duration) || duration <= 0) {
      return total;
    }

    return total + Math.min(45, duration * Math.floor(loops));
  }, 0);
}

function duplicateAssetIds(playlist) {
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

function providerIds(playlist) {
  return [...new Set(playlist.map((clip) => clip.providerId).filter(Boolean))];
}

function playlistHasProvider(playlist, providerId) {
  return playlist.some((clip) => clip.providerId === providerId);
}

function assertReport(report) {
  if (
    !report.ok ||
    !report.completion.targetReached ||
    report.completion.initialPlaylistCount !== 1 ||
    report.completion.finalPlaylistCount < args.targetCount ||
    report.completion.duplicateAssetIds.length > 0 ||
    !report.completion.providerIds.includes("uploads") ||
    !report.completion.providerIds.includes("local-folder") ||
    (!args.skipCancel && report.cancel.finalStatus !== "cancelled") ||
    (!args.skipCancel && report.cancel.activeSetRunsAfterCancel !== 0) ||
    !report.upload.playlistVisible ||
    report.memory.sampleCount < 2 ||
    report.memory.peakRssMb > report.memory.maxRssMb
  ) {
    throw new Error(
      `set autopilot runtime smoke failed: ${JSON.stringify(report)}`,
    );
  }
}

function parseArgs(argv) {
  const parsed = {
    autopilotTimeoutMs: 90_000,
    cancelDelayMs: 100,
    cancelMaxDownloads: 8,
    cancelTargetCount: 10,
    cancelTargetDurationSeconds: 300,
    cancelTimeoutMs: 10_000,
    clipDurationSeconds: 10,
    curatorTimeoutSeconds: 900,
    fastFixtures: false,
    fetchTimeoutMs: 8_000,
    keepData: false,
    maxDownloads: 2,
    maxRssMb: 4096,
    minDurationSeconds: 10,
    perQueryLimit: 12,
    pollMs: 500,
    sampleMs: 1000,
    sourceClipCount: 4,
    startupTimeoutMs: 30_000,
    skipCancel: false,
    targetCount: 5,
    targetDurationSeconds: 150,
    uploadTimeoutMs: 60_000,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--autopilot-timeout-ms") {
      parsed.autopilotTimeoutMs = boundedInt(
        argv[++index],
        5_000,
        300_000,
        parsed.autopilotTimeoutMs,
      );
    } else if (arg === "--cancel-delay-ms") {
      parsed.cancelDelayMs = boundedInt(
        argv[++index],
        0,
        10_000,
        parsed.cancelDelayMs,
      );
    } else if (arg === "--cancel-timeout-ms") {
      parsed.cancelTimeoutMs = boundedInt(
        argv[++index],
        1_000,
        120_000,
        parsed.cancelTimeoutMs,
      );
    } else if (arg === "--clip-duration-seconds") {
      parsed.clipDurationSeconds = boundedInt(
        argv[++index],
        10,
        60,
        parsed.clipDurationSeconds,
      );
    } else if (arg === "--curator-timeout-seconds") {
      parsed.curatorTimeoutSeconds = boundedInt(
        argv[++index],
        30,
        3_600,
        parsed.curatorTimeoutSeconds,
      );
    } else if (arg === "--fast-fixtures") {
      parsed.fastFixtures = true;
    } else if (arg === "--fetch-timeout-ms") {
      parsed.fetchTimeoutMs = boundedInt(
        argv[++index],
        1_000,
        60_000,
        parsed.fetchTimeoutMs,
      );
    } else if (arg === "--keep-data") {
      parsed.keepData = true;
    } else if (arg === "--max-downloads") {
      parsed.maxDownloads = boundedInt(
        argv[++index],
        1,
        200,
        parsed.maxDownloads,
      );
    } else if (arg === "--max-rss-mb") {
      parsed.maxRssMb = boundedInt(argv[++index], 256, 65536, parsed.maxRssMb);
    } else if (arg === "--min-duration-seconds") {
      parsed.minDurationSeconds = boundedInt(
        argv[++index],
        1,
        900,
        parsed.minDurationSeconds,
      );
    } else if (arg === "--per-query-limit") {
      parsed.perQueryLimit = boundedInt(
        argv[++index],
        1,
        20,
        parsed.perQueryLimit,
      );
    } else if (arg === "--poll-ms") {
      parsed.pollMs = boundedInt(argv[++index], 100, 10_000, parsed.pollMs);
    } else if (arg === "--sample-ms") {
      parsed.sampleMs = boundedInt(argv[++index], 250, 10_000, parsed.sampleMs);
    } else if (arg === "--source-clip-count") {
      parsed.sourceClipCount = boundedInt(
        argv[++index],
        4,
        300,
        parsed.sourceClipCount,
      );
    } else if (arg === "--startup-timeout-ms") {
      parsed.startupTimeoutMs = boundedInt(
        argv[++index],
        1_000,
        120_000,
        parsed.startupTimeoutMs,
      );
    } else if (arg === "--skip-cancel") {
      parsed.skipCancel = true;
    } else if (arg === "--target-count") {
      parsed.targetCount = boundedInt(
        argv[++index],
        1,
        300,
        parsed.targetCount,
      );
    } else if (arg === "--target-duration-seconds") {
      parsed.targetDurationSeconds = boundedInt(
        argv[++index],
        1,
        12 * 60 * 60,
        parsed.targetDurationSeconds,
      );
    } else if (arg === "--upload-timeout-ms") {
      parsed.uploadTimeoutMs = boundedInt(
        argv[++index],
        5_000,
        300_000,
        parsed.uploadTimeoutMs,
      );
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  parsed.targetCount = Math.max(
    parsed.targetCount,
    Math.ceil(parsed.targetDurationSeconds / 45),
  );
  parsed.cancelMaxDownloads = Math.min(
    parsed.cancelMaxDownloads,
    parsed.sourceClipCount,
  );
  return parsed;
}

function boundedInt(value, min, max, fallback) {
  const parsed = Number(value);

  return Number.isFinite(parsed)
    ? Math.min(max, Math.max(min, Math.floor(parsed)))
    : fallback;
}

function throwIfAborted() {
  if (abortReason) {
    throw new Error(abortReason);
  }

  if (childClosed) {
    throw new Error("electron app exited unexpectedly");
  }
}
