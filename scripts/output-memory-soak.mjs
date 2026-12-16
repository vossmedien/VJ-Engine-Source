#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { electronLaunchArgs, root } from "./run-command.mjs";
import { sampleDiskSpace, summarizeDisk } from "./network-smoke-helpers.mjs";
import {
  evaluateControlReactCommitGate,
  evaluateOutputMemoryStability,
  sampleOutputProcess,
  summarizeOutputMemory,
  summarizeOutputSoakCoverage,
  strictOutputSoakCapacityPassed,
} from "./output-soak-metrics.mjs";
import {
  outputMemorySoakUsage,
  parseOutputMemorySoakArgs,
} from "./output-memory-soak-options.mjs";
import { killProcessTree, processTreeSnapshot } from "./process-guard.mjs";
import {
  playbackStallLimitMs,
  rendererResponsivenessLimitMs,
  sourceCadenceToleranceRatio,
  steadyStateCfrSkipRateLimit,
  transitionCfrSkipRateLimit,
} from "./production-cadence-policy.mjs";
import {
  readLongTaskProbe,
  startControlLongTaskProbe,
  waitForControlRendererReady,
} from "./renderer-performance-probe.mjs";
import {
  captureRemoteTransportSnapshot,
  measureLocalCommandAcks,
  measureRemoteCommandAcks,
  openRemoteTransportObserver,
  summarizeRemoteTransport,
} from "./runtime-command-probe.mjs";
import { summarizeRuntimePerformance } from "./runtime-performance-summary.mjs";
import { seedRuntimeVideoLibrary } from "./runtime-video-fixtures.mjs";
import {
  assertLiveSmokeCapacity,
  readLiveSmokeCapacity,
  readCpuSnapshot,
  readRuntimeCpuCapacity,
  waitForLiveSmokeCapacity,
} from "./live-smoke-capacity.mjs";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(outputMemorySoakUsage());
  process.exit(0);
}

const args = parseOutputMemorySoakArgs(process.argv.slice(2));
await initializeProgressFile(args.progressJsonl);
let hostCapacity = null;
try {
  hostCapacity = args.allowBusyDiagnostic
    ? readLiveSmokeCapacity()
    : args.capacityWaitMs > 0
      ? await waitForLiveSmokeCapacity({ timeoutMs: args.capacityWaitMs })
      : assertLiveSmokeCapacity();
  assertStrictInitialCapacity(hostCapacity, args.allowBusyDiagnostic);
} catch (error) {
  const failedPreflight = {
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    hostCapacity: hostCapacity ?? error?.capacity ?? null,
    stage: "host-capacity",
  };
  await writeReport(args.reportJson, failedPreflight);
  console.error(JSON.stringify(failedPreflight, null, 2));
  process.exit(1);
}

if (args.preflightOnly) {
  const preflight = {
    ok: false,
    diagnosticReady: args.allowBusyDiagnostic,
    gateReady: !args.allowBusyDiagnostic,
    hostCapacity,
    stage: "preflight-complete",
  };
  await writeReport(args.reportJson, preflight);
  console.log(JSON.stringify(preflight, null, 2));
  process.exit(0);
}

const runtimeRoot = await fs.mkdtemp(path.join(os.tmpdir(), "vj-output-soak-"));
const appPort = await reserveLoopbackPort();
const debuggingPort = await reserveLoopbackPort();
const token = `output-soak-${cryptoRandomSuffix()}`;
const diskSamples = [];
const memorySamples = [];
const performanceSamples = [];
const runtimeCapacitySamples = [];
const startedAt = Date.now();
const schedulerEvents = [];
let abortReason = "";
let childClosed = false;
let consecutiveRuntimeBusy = 0;
let latestStatus = null;
let maximumConsecutiveRuntimeBusy = 0;
let measurementStartSample = 0;
let microphone = null;
let resourceSampleInFlight = null;
let runCompleted = false;
let controlDebugger = null;
let commandAck = null;
let rendererLongTasks = null;
let remoteTransport = null;
let transportBefore = null;
let transportObserver = null;
let stage = "fixture-seed";

await writeReport(args.reportJson, {
  ok: false,
  diagnostic: diagnosticMetadata(),
  hostCapacity,
  runtimePreserved: true,
  runtimeRoot,
  stage,
});

try {
  await sampleDiskSpace(runtimeRoot, diskSamples, diskLimits(), {
    forceRuntimeMeasure: true,
  });
  await seedRuntimeVideoLibrary({
    assetIdPrefix: "asset_output_soak",
    clipCount: args.clipCount,
    clipDurationSeconds: args.clipDurationSeconds,
    fixtureTimeoutMs: args.allowBusyDiagnostic ? args.startupTimeoutMs : 30_000,
    metadata: { output_soak: true, scene_cut_count: 6 },
    runtimeRoot,
    sourceHashPrefix: "output-soak",
    titlePrefix: "Output Soak Dance Clip",
  });
  await sampleDiskSpace(runtimeRoot, diskSamples, diskLimits(), {
    forceRuntimeMeasure: true,
  });
} catch (error) {
  const fixtureReport = {
    ok: false,
    abortReason: error instanceof Error ? error.message : String(error),
    diagnostic: diagnosticMetadata(),
    disk: summarizeDisk(diskSamples, diskLimits()),
    hostCapacity,
    runtimePreserved: true,
    runtimeRoot,
    stage,
  };
  await writeReport(args.reportJson, fixtureReport);
  console.error(JSON.stringify(fixtureReport, null, 2));
  process.exit(1);
}

let previousHostCpu = readCpuSnapshot();
const child = spawn("pnpm", electronLaunchArgs(), {
  cwd: root,
  detached: true,
  env: {
    ...process.env,
    VJ_ENGINE_DATA_DIR: runtimeRoot,
    VJ_ENGINE_DISABLE_OUTPUT_CLOSE_SHORTCUTS: "1",
    VJ_ENGINE_NATIVE_FRAME_PROBE: "1",
    VJ_ENGINE_REMOTE_BIND_HOST: "127.0.0.1",
    VJ_ENGINE_REMOTE_DEBUGGING_PORT: String(debuggingPort),
    VJ_ENGINE_REMOTE_PORT: String(appPort),
    VJ_ENGINE_REMOTE_TOKEN: token,
    VJ_ENGINE_SPOTIFY_DESKTOP: "0",
    VJ_ENGINE_TRACK_PREGEN_AI_CONFIRMED: "0",
    VJ_ENGINE_TRACK_PREGEN_DISCOVERY: "0",
    VJ_ENGINE_TRACK_PREGEN_INCLUDE_AI: "0",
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

const removeSignalHandlers = registerSignalHandlers(child);
const resourceTimer = setInterval(() => {
  void sampleResources().catch((error) => {
    abortReason ||= error instanceof Error ? error.message : String(error);
  });
}, args.sampleMs);

try {
  stage = "remote-ready";
  await waitForRemoteReady(appPort, token);
  stage = "library-refresh";
  const initialStatus = await waitForPlaylist(appPort, token, args.minPlaylist);
  latestStatus = initialStatus;
  stage = "control-renderer-ready";
  await waitForControlRendererReady({
    assertActive: throwIfAborted,
    port: debuggingPort,
    timeoutMs: args.startupTimeoutMs,
  });
  stage = "beat-clock-ready";
  await waitForBeatClockPresence(appPort, token);
  stage = "shuffle-setup";
  await waitForRemoteState(
    { command: "set-shuffle-enabled", enabled: true },
    (payload) => payload.playerState?.visual?.settings?.shuffle === true,
    "shuffle setting",
  );
  stage = "loop-limit-setup";
  await waitForRemoteState(
    { command: "set-max-clip-loops", value: args.maxClipLoops },
    (payload) =>
      payload.playerState?.visual?.settings?.maxClipLoops === args.maxClipLoops,
    "clip loop setting",
  );
  stage = "autoplay-setup";
  await waitForRemoteState(
    { command: "set-autoplay-enabled", enabled: true },
    (payload) => payload.playerState?.visual?.settings?.enabled === true,
    "autoplay setting",
  );
  stage = "microphone-start";
  microphone = await waitForMicrophone(appPort, token);
  stage = "output-open";
  await waitForOutputOpen(appPort, token);
  await delay(args.openSettleMs);
  stage = "performance-probes";
  controlDebugger = await startControlLongTaskProbe({
    assertActive: throwIfAborted,
    port: debuggingPort,
    timeoutMs: args.startupTimeoutMs,
  });
  transportObserver = await openRemoteTransportObserver({
    clientCount: 1,
    socketUrl: remoteSocketUrl(appPort, token),
  });
  const transportStatusBefore = await status(appPort, token);
  transportBefore = captureRemoteTransportSnapshot(
    transportStatusBefore.remote,
    transportObserver.snapshot(),
  );
  const commandAckTimeoutMs = args.allowBusyDiagnostic ? 30_000 : 2_000;
  commandAck = { local: null, remote: null };
  commandAck.local = await measureLocalCommandAcks(controlDebugger, {
    timeoutMs: commandAckTimeoutMs,
  });
  commandAck.remote = await measureRemoteCommandAcks({
    commandUrl: remoteUrl(appPort, token, "/api/remote/command"),
    statusUrl: remoteUrl(appPort, token, "/api/remote/status"),
    timeoutMs: commandAckTimeoutMs,
  });
  stage = "scheduler-control";
  await waitForRemoteState(
    { command: "set-autoplay-enabled", enabled: false },
    (payload) => payload.playerState?.visual?.settings?.enabled === false,
    "controlled scheduler ownership",
  );
  measurementStartSample = memorySamples.length;
  await sampleResources();

  stage = "scheduler-switches";
  const events = await runSchedulerSwitches(
    appPort,
    token,
    args,
    schedulerEvents,
  );
  if (args.holdMs >= 3_000) {
    // A real crossfade fills most of each hold, so steady cadence windows only
    // complete once switching stops; measure one before ending the sampling.
    stage = "steady-cadence";
    await waitForSteadyCadenceSample(args.startupTimeoutMs);
  }

  clearInterval(resourceTimer);
  await waitForResourceSample();
  await sampleResources({ forceDiskMeasure: true });
  const memorySummary = summarizeOutputMemory(
    memorySamples,
    args,
    measurementStartSample,
  );
  rendererLongTasks = await readLongTaskProbe(controlDebugger);
  remoteTransport = await finishRemoteTransportEvidence();
  const runtimePerformance = summarizeRuntimePerformance(
    performanceSamples,
    rendererLongTasks,
  );
  const performance = {
    ...runtimePerformance,
    commandAck,
    controlReactCommits: evaluateControlReactCommitGate(
      rendererLongTasks?.reactCommits,
    ),
    coverage: summarizeOutputSoakCoverage({
      cadenceRequired: args.holdMs >= 3_000,
      holdMs: args.holdMs,
      iterations: args.iterations,
      nativeCadence: runtimePerformance.nativeCadence,
      postWarmupResourceSamples: memorySummary.postWarmupSamples,
      sampleMs: args.sampleMs,
      warmupSamples: args.warmupSamples,
    }),
    remoteTransport,
  };

  stage = "cleanup";
  await waitForOutputClosed(appPort, token);
  await delay(args.closeSettleMs);
  const stopped = await waitForBeatClockStop(appPort, token);
  const cleanupSample = await sampleOutputProcess(child.pid, runtimeRoot);
  const memory = {
    ...memorySummary,
    stability: evaluateOutputMemoryStability(
      memorySummary,
      cleanupSample?.memory?.rssMb,
    ),
  };
  const finalStatus = await status(appPort, token);
  latestStatus = finalStatus;
  clearInterval(resourceTimer);
  await resourceSampleInFlight;
  const trackedSnapshot = await processTreeSnapshot(child.pid);
  const trackedPids =
    trackedSnapshot?.processes.map((process) => process.pid) ?? [];
  const closeResult = await shutdownChild(child, closePromise);
  clearInterval(resourceTimer);
  const remainingTrackedPids = await waitForTrackedProcessesExit(trackedPids);
  const report = {
    ok: true,
    cadenceRequired: args.holdMs >= 3_000,
    clipCount: initialStatus.playerState.playlist.length,
    closeResult,
    duplicateRecent: events.some((event) => event.duplicateRecent),
    disk: summarizeDisk(diskSamples, diskLimits()),
    diagnostic: diagnosticMetadata(),
    durationMs: Date.now() - startedAt,
    holdMs: args.holdMs,
    hostCapacity,
    hostRuntimeCapacity: summarizeRuntimeCapacity(),
    iterationsCompleted: events.length,
    iterationsRequested: args.iterations,
    maxClipLoops: args.maxClipLoops,
    memory,
    microphone,
    performance,
    outputOpenAfterClose: Boolean(finalStatus.playerState.outputOpen),
    processCleanup: {
      appTreeGone: !processExists(child.pid),
      remainingTrackedPids,
      trackedPidCount: trackedPids.length,
    },
    remotePort: appPort,
    runtimePreserved: args.keepData,
    runtimeRoot: args.keepData ? runtimeRoot : null,
    selectedClipId: finalStatus.playerState.selectedClipId ?? null,
    stage: "complete",
    spotifyDesktopEnabled: false,
    stopped,
    transitionMs: args.transitionMs,
    switches: {
      first: events.at(0) ?? null,
      last: events.at(-1) ?? null,
      recentWindow: args.recentWindow,
      switchCount: finalStatus.playerState.visual.switchCount,
    },
  };

  let observationFailure = null;
  try {
    assertReport(report, {
      requireStrictCapacity: !args.allowBusyDiagnostic,
    });
  } catch (error) {
    if (!args.allowBusyDiagnostic) {
      throw error;
    }
    observationFailure = error instanceof Error ? error.message : String(error);
  }

  if (args.allowBusyDiagnostic) {
    const diagnosticReport = {
      ...report,
      abortReason: observationFailure,
      diagnostic: {
        ...report.diagnostic,
        observationChecksPassed: observationFailure === null,
      },
      executionCompleted: true,
      ok: false,
      runtimePreserved: observationFailure !== null || args.keepData,
      runtimeRoot:
        observationFailure !== null || args.keepData ? runtimeRoot : null,
    };
    await writeReport(args.reportJson, diagnosticReport);
    runCompleted = observationFailure === null;
    console.error(JSON.stringify(diagnosticReport, null, 2));
    process.exitCode = 1;
  } else {
    await writeReport(args.reportJson, report);
    runCompleted = true;
    console.log(JSON.stringify(report, null, 2));
  }
} catch (error) {
  clearInterval(resourceTimer);
  await waitForResourceSample().catch(() => undefined);
  if (controlDebugger && !rendererLongTasks) {
    rendererLongTasks = await readLongTaskProbe(controlDebugger).catch(
      () => null,
    );
  }
  if (transportObserver && transportBefore && !remoteTransport) {
    remoteTransport = await finishRemoteTransportEvidence().catch(() => null);
  }
  const trackedSnapshot = await processTreeSnapshot(child.pid).catch(
    () => null,
  );
  const trackedPids =
    trackedSnapshot?.processes.map((process) => process.pid) ?? [];
  const closeResult = await shutdownChild(child, closePromise);
  const remainingTrackedPids = await waitForTrackedProcessesExit(trackedPids);
  const message = error instanceof Error ? error.message : String(error);
  const failedMemory = summarizeOutputMemory(
    memorySamples,
    args,
    measurementStartSample,
  );
  const failedRuntimePerformance = summarizeRuntimePerformance(
    performanceSamples,
    rendererLongTasks,
  );
  const failedReport = {
    ok: false,
    abortReason: abortReason || message,
    childClosed,
    closeResult,
    disk: summarizeDisk(diskSamples, diskLimits()),
    diagnostic: diagnosticMetadata(),
    eventsTail: schedulerEvents.slice(-16),
    latestStatus: summarizeRuntimeStatus(latestStatus),
    hostCapacity,
    hostRuntimeCapacity: summarizeRuntimeCapacity(),
    iterationsCompleted: schedulerEvents.length,
    iterationsRequested: args.iterations,
    memory: failedMemory,
    microphone,
    performance: {
      ...failedRuntimePerformance,
      commandAck,
      controlReactCommits: evaluateControlReactCommitGate(
        rendererLongTasks?.reactCommits,
      ),
      coverage: summarizeOutputSoakCoverage({
        cadenceRequired: args.holdMs >= 3_000,
        holdMs: args.holdMs,
        iterations: args.iterations,
        nativeCadence: failedRuntimePerformance.nativeCadence,
        postWarmupResourceSamples: failedMemory.postWarmupSamples,
        sampleMs: args.sampleMs,
        warmupSamples: args.warmupSamples,
      }),
      remoteTransport,
    },
    outputTail: redactSecrets(outputTail.value()),
    processCleanup: {
      appTreeGone: !processExists(child.pid),
      remainingTrackedPids,
      trackedPidCount: trackedPids.length,
    },
    runtimePreserved: true,
    runtimeRoot,
    stage,
    transitionMs: args.transitionMs,
  };
  await writeReport(args.reportJson, failedReport);
  console.error(JSON.stringify(failedReport, null, 2));
  process.exitCode = 1;
} finally {
  clearInterval(resourceTimer);
  removeSignalHandlers();
  if (transportObserver) {
    await transportObserver.close().catch(() => undefined);
  }
  controlDebugger?.close();
  killProcessTree(child.pid, "SIGKILL");
  if (!args.keepData && runCompleted) {
    await fs.rm(runtimeRoot, { force: true, recursive: true });
  }
}

async function runSchedulerSwitches(port, token, options, events) {
  const recentClipIds = [];
  const recentAssetIds = [];
  latestStatus = await status(port, token);
  for (let index = 0; index < options.iterations; index += 1) {
    throwIfAborted();
    const beatIndex = nextControlledSwitchBeat(
      latestStatus,
      options.intervalBeats,
    );
    const observedBefore = runtimeSwitchCount(latestStatus);
    if (observedBefore === null) {
      latestStatus = await status(port, token);
    }
    const baselineSwitchCount = runtimeSwitchCount(latestStatus);
    if (baselineSwitchCount === null) {
      throw new Error(`missing switch count before switch ${index + 1}`);
    }
    const expectedSwitchCount = baselineSwitchCount + 1;
    const commandResult = await command(
      port,
      token,
      {
        beatIndex,
        command: "trigger-scheduler-switch",
        confidence: 0.99,
        crossfadeMs: options.transitionMs,
        nextSwitchBeat: beatIndex + options.intervalBeats,
        reason: "output memory soak",
      },
      {
        idempotencyKey: `${token}-switch-${index + 1}`,
        retryMs: diagnosticRetryMs(),
      },
    );
    const commandSwitchCount = runtimeSwitchCount(commandResult.state);
    if (commandSwitchCount !== expectedSwitchCount) {
      throw new Error(
        `unexpected command switch count at switch ${index + 1}: expected ${expectedSwitchCount}, observed ${commandSwitchCount ?? "missing"}`,
      );
    }
    await delayWithAbort(options.holdMs);
    const current = await status(port, token);
    latestStatus = current;
    const observedSwitchCount = runtimeSwitchCount(current);
    if (observedSwitchCount !== expectedSwitchCount) {
      throw new Error(
        `unexpected switch count after switch ${index + 1}: expected ${expectedSwitchCount}, observed ${observedSwitchCount ?? "missing"}`,
      );
    }
    if (current.playerState?.outputOpen !== true) {
      throw new Error(`output window closed during switch ${index + 1}`);
    }

    const clip = selectedClip(current.playerState);

    if (!clip) {
      throw new Error(`missing selected clip after switch ${index + 1}`);
    }

    const assetId = clip.assetId ?? clip.id;
    const duplicateRecent =
      recentClipIds.includes(clip.id) || recentAssetIds.includes(assetId);

    events.push({
      assetId,
      clipId: clip.id,
      duplicateRecent,
      index: index + 1,
      playbackHistoryAssetCount:
        current.playerState.playbackHistory?.recentAssetIds?.length ?? null,
      playbackHistoryClipCount:
        current.playerState.playbackHistory?.recentClipIds?.length ?? null,
      switchCount: current.playerState.visual.switchCount,
      title: clip.title,
    });
    await appendProgress(options.progressJsonl, {
      at: new Date().toISOString(),
      event: "output-switch",
      payload: {
        index: index + 1,
        availableDiskMb: diskSamples.at(-1)?.availableMb ?? null,
        rssMb: memorySamples.at(-1)?.rssMb ?? null,
        runtimeDiskMb: diskSamples.at(-1)?.runtimeUsedMb ?? null,
        switchCount: current.playerState.visual.switchCount,
        title: clip.title,
      },
    });

    if (duplicateRecent) {
      throw new Error(
        `recent clip repeated during switch ${index + 1}: ${JSON.stringify({
          assetId,
          clipId: clip.id,
          playlistCount: current.playerState?.playlist?.length ?? null,
          playbackHistoryAssetCount:
            current.playerState?.playbackHistory?.recentAssetIds?.length ??
            null,
          playbackHistoryClipCount:
            current.playerState?.playbackHistory?.recentClipIds?.length ?? null,
          recentAssetIds: recentAssetIds.slice(0, options.recentWindow),
          recentClipIds: recentClipIds.slice(0, options.recentWindow),
          switchCount: current.playerState?.visual?.switchCount ?? null,
        })}`,
      );
    }

    recentClipIds.unshift(clip.id);
    recentClipIds.splice(options.recentWindow);
    recentAssetIds.unshift(assetId);
    recentAssetIds.splice(options.recentWindow);
  }

  return events;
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

async function waitForPlaylist(port, token, minPlaylist) {
  const startedAt = Date.now();
  let lastRefreshAt = 0;

  while (Date.now() - startedAt < args.startupTimeoutMs) {
    throwIfAborted();
    const payload = await status(port, token);
    const playlist = payload.playerState?.playlist;

    if (Array.isArray(playlist) && playlist.length >= minPlaylist) {
      return payload;
    }

    if (Date.now() - lastRefreshAt >= 2_000) {
      await diagnosticSetupCommand({ command: "refresh-library" });
      lastRefreshAt = Date.now();
    }
    await delay(250);
  }

  throw new Error(`playlist did not reach ${minPlaylist} clips`);
}

async function waitForOutputOpen(port, token) {
  const startedAt = Date.now();
  let lastOpenAt = 0;

  while (Date.now() - startedAt < args.startupTimeoutMs) {
    throwIfAborted();
    const payload = await status(port, token);

    if (payload.playerState?.outputOpen === true) {
      return payload;
    }

    if (Date.now() - lastOpenAt >= 2_000) {
      await diagnosticSetupCommand({ command: "open-output" });
      lastOpenAt = Date.now();
    }

    await delay(250);
  }

  throw new Error("output window did not open");
}

async function waitForOutputClosed(port, token) {
  const startedAt = Date.now();
  let lastCloseAt = 0;

  while (Date.now() - startedAt < args.startupTimeoutMs) {
    throwIfAborted();
    const payload = await status(port, token);
    if (payload.playerState?.outputOpen === false) {
      return payload;
    }
    if (Date.now() - lastCloseAt >= 2_000) {
      await diagnosticSetupCommand({ command: "close-output" });
      lastCloseAt = Date.now();
    }
    await delay(250);
  }

  throw new Error("output window did not close");
}

async function waitForMicrophone(port, token) {
  const startedAt = Date.now();
  let lastStartAt = 0;
  let lastState = null;
  while (Date.now() - startedAt < args.startupTimeoutMs) {
    throwIfAborted();
    const state = (await status(port, token)).beatClockState;
    lastState = state ?? null;
    if (state?.status === "error" || state?.status === "permission-denied") {
      throw new Error(`microphone failed: ${state.message ?? state.status}`);
    }
    if (state?.mode === "live" && state.status === "running") {
      return { mode: state.mode, status: state.status };
    }
    if (
      (!state || state.mode === "idle") &&
      Date.now() - lastStartAt >= 2_000
    ) {
      await diagnosticSetupCommand({ command: "start-live" });
      lastStartAt = Date.now();
    }
    await delay(100);
  }
  throw new Error(
    `microphone did not start: ${JSON.stringify(lastState ?? {})}`,
  );
}

async function waitForBeatClockPresence(port, token) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < args.startupTimeoutMs) {
    throwIfAborted();
    const state = (await status(port, token)).beatClockState;
    if (
      state &&
      typeof state === "object" &&
      typeof state.mode === "string" &&
      typeof state.status === "string"
    ) {
      return state;
    }
    await delay(250);
  }
  throw new Error("renderer beat clock did not become ready");
}

async function waitForBeatClockStop(port, token) {
  const startedAt = Date.now();
  let lastStopAt = 0;
  while (Date.now() - startedAt < args.startupTimeoutMs) {
    throwIfAborted();
    const state = (await status(port, token)).beatClockState;
    if (state?.mode === "idle" && state.status === "idle") {
      return { mode: state.mode, status: state.status };
    }
    if (Date.now() - lastStopAt >= 2_000) {
      await diagnosticSetupCommand({ command: "stop-beatclock" });
      lastStopAt = Date.now();
    }
    await delay(100);
  }
  throw new Error("beat clock did not stop");
}

async function command(port, token, payload, options = {}) {
  const headers = { "content-type": "application/json" };
  if (options.idempotencyKey) {
    headers["idempotency-key"] = options.idempotencyKey;
  }
  const { json, response } = await fetchJsonWithRetry(
    remoteUrl(port, token, "/api/remote/command"),
    {
      body: JSON.stringify(payload),
      headers,
      method: "POST",
    },
    options.retryMs ?? 0,
  );

  if (!response.ok || json.ok === false) {
    throw new Error(
      `remote command failed (${response.status}): ${JSON.stringify(json)}`,
    );
  }

  return json;
}

async function status(port, token, retryMs = diagnosticRetryMs()) {
  const { json, response } = await fetchJsonWithRetry(
    remoteUrl(port, token, "/api/remote/status"),
    undefined,
    retryMs,
  );

  if (!response.ok || json.ok === false) {
    throw new Error(`remote status failed (${response.status})`);
  }

  return json;
}

async function diagnosticSetupCommand(payload) {
  try {
    return await command(appPort, token, payload);
  } catch (error) {
    if (!args.allowBusyDiagnostic || error?.name !== "RemoteTransportError") {
      throw error;
    }
    return {
      ok: false,
      transportUncertain: true,
    };
  }
}

function diagnosticRetryMs() {
  return args.allowBusyDiagnostic ? Math.min(30_000, args.startupTimeoutMs) : 0;
}

async function waitForRemoteState(payload, predicate, label) {
  const startedAt = Date.now();
  let lastCommandAt = 0;
  let lastStatus = null;

  while (Date.now() - startedAt < args.startupTimeoutMs) {
    throwIfAborted();
    lastStatus = await status(appPort, token);
    latestStatus = lastStatus;
    if (predicate(lastStatus)) {
      return lastStatus;
    }
    if (Date.now() - lastCommandAt >= 2_000) {
      await diagnosticSetupCommand(payload);
      lastCommandAt = Date.now();
    }
    await delay(250);
  }

  throw new Error(
    `${label} did not converge: ${JSON.stringify(summarizeRuntimeStatus(lastStatus))}`,
  );
}

async function fetchJsonWithRetry(url, init, retryMs) {
  const deadline = retryMs > 0 ? Date.now() + retryMs : null;
  while (true) {
    throwIfAborted();
    const remainingMs = deadline ? Math.max(1, deadline - Date.now()) : 10_000;
    const attemptTimeoutMs = Math.min(10_000, remainingMs);
    try {
      const timeoutSignal = AbortSignal.timeout(attemptTimeoutMs);
      const signal = init?.signal
        ? AbortSignal.any([init.signal, timeoutSignal])
        : timeoutSignal;
      const response = await fetch(url, { ...init, signal });
      const json = await response.json();
      return { json, response };
    } catch (error) {
      throwIfAborted();
      if (deadline === null || Date.now() >= deadline) {
        const transportError = new Error(
          `remote transport failed: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
        transportError.name = "RemoteTransportError";
        throw transportError;
      }
      await delayWithAbort(Math.min(250, Math.max(1, deadline - Date.now())));
    }
  }
}

async function finishRemoteTransportEvidence() {
  if (!transportObserver || !transportBefore) {
    throw new Error("remote transport measurement was not started");
  }
  await delay(100);
  const payload = await status(appPort, token);
  const after = captureRemoteTransportSnapshot(
    payload.remote,
    transportObserver.snapshot(),
  );
  const summary = summarizeRemoteTransport(transportBefore, after);
  await transportObserver.close();
  transportObserver = null;
  return summary;
}

async function samplePerformance(pid, samples, performance, maxRssMb) {
  const sample = await sampleOutputProcess(pid, runtimeRoot);
  if (!sample) return;
  samples.push(sample.memory);
  performance.push(sample.performance);
  if (sample.memory.rssMb > maxRssMb) {
    throw new Error(
      `rss limit exceeded ${sample.memory.rssMb}MB > ${maxRssMb}MB`,
    );
  }
}

function sampleResources({ forceDiskMeasure = false } = {}) {
  if (resourceSampleInFlight) {
    return resourceSampleInFlight;
  }

  const pending = (async () => {
    const runtimeCapacity = await sampleRuntimeCapacity();
    if (
      runtimeCapacity.foreignBusy &&
      !runtimeCapacity.overridden &&
      !args.allowBusyDiagnostic
    ) {
      consecutiveRuntimeBusy += 1;
      maximumConsecutiveRuntimeBusy = Math.max(
        maximumConsecutiveRuntimeBusy,
        consecutiveRuntimeBusy,
      );
    } else {
      consecutiveRuntimeBusy = 0;
    }
    if (consecutiveRuntimeBusy >= 3) {
      throw new Error(
        `live_smoke_runtime_system_busy: aggregate CPU=${runtimeCapacity.cpuPercent}%, own=${runtimeCapacity.ownCpuPercent}% for ${consecutiveRuntimeBusy} foreign-busy samples`,
      );
    }

    return Promise.all([
      samplePerformance(
        child.pid,
        memorySamples,
        performanceSamples,
        args.maxRssMb,
      ),
      sampleDiskSpace(runtimeRoot, diskSamples, diskLimits(), {
        forceRuntimeMeasure: forceDiskMeasure,
      }),
    ]);
  })().finally(() => {
    if (resourceSampleInFlight === pending) {
      resourceSampleInFlight = null;
    }
  });
  resourceSampleInFlight = pending;
  return pending;
}

async function sampleRuntimeCapacity() {
  const own = await processTreeSnapshot(child.pid);
  if (!own) throw new Error("live_smoke_missing_process_cpu_measurement");
  const { capacity, snapshot } = readRuntimeCpuCapacity(
    previousHostCpu,
    own.cpuPercent,
    own.processes.map((row) => row.pid),
  );
  previousHostCpu = snapshot;
  capacity.overridden = process.env.VJ_ENGINE_ALLOW_BUSY_LIVE_SMOKE === "1";
  runtimeCapacitySamples.push({ atMs: Date.now(), ...capacity });
  return capacity;
}

function summarizeRuntimeCapacity() {
  return {
    policy: "aggregate-cpu-v1",
    busySampleCount: runtimeCapacitySamples.filter((sample) => sample.busy)
      .length,
    foreignBusySampleCount: runtimeCapacitySamples.filter(
      (sample) => sample.foreignBusy,
    ).length,
    limit: runtimeCapacitySamples.at(-1)?.limit ?? null,
    maxConsecutiveBusy: maximumConsecutiveRuntimeBusy,
    maxCpuPercent: runtimeCapacitySamples.length
      ? Math.max(...runtimeCapacitySamples.map((sample) => sample.cpuPercent))
      : null,
    foreignBusySamples: runtimeCapacitySamples.filter(
      (sample) => sample.foreignBusy,
    ),
    overriddenSampleCount: runtimeCapacitySamples.filter(
      (sample) => sample.overridden,
    ).length,
    sampleCount: runtimeCapacitySamples.length,
  };
}

async function waitForSteadyCadenceSample(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (
    summarizeRuntimePerformance(performanceSamples, null).nativeCadence
      .steadySampleCount === 0
  ) {
    throwIfAborted();
    if (Date.now() >= deadline) {
      throw new Error(
        "native output did not publish a steady cadence sample after switching",
      );
    }
    await delay(Math.min(args.sampleMs, 1_000));
  }
}

async function waitForResourceSample() {
  if (resourceSampleInFlight) {
    await resourceSampleInFlight;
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

function waitForProcessClose(closePromise, timeoutMs) {
  return Promise.race([closePromise, delay(timeoutMs).then(() => null)]);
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

function remoteUrl(port, token, pathname) {
  const url = new URL(`http://127.0.0.1:${port}${pathname}`);
  url.searchParams.set("token", token);
  return url;
}

function remoteSocketUrl(port, token) {
  const url = new URL(`ws://127.0.0.1:${port}/api/remote/socket`);
  url.searchParams.set("token", token);
  return url;
}

function selectedClip(playerState) {
  const selectedClipId = playerState?.selectedClipId;
  const playlist = playerState?.playlist;

  if (!selectedClipId || !Array.isArray(playlist)) {
    return null;
  }

  return playlist.find((clip) => clip.id === selectedClipId) ?? null;
}

function summarizeRuntimeStatus(payload) {
  const playerState = payload?.playerState;

  if (!playerState) {
    return null;
  }

  return {
    outputOpen: Boolean(playerState.outputOpen),
    playlistCount: Array.isArray(playerState.playlist)
      ? playerState.playlist.length
      : null,
    selectedClipId: playerState.selectedClipId ?? null,
    switchCount: playerState.visual?.switchCount ?? null,
  };
}

function runtimeSwitchCount(payload) {
  const value = payload?.playerState?.visual?.switchCount;
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function nextControlledSwitchBeat(payload, intervalBeats) {
  const visual = payload?.playerState?.visual;
  const anchors = [visual?.lastSwitchBeat, visual?.frame?.beatIndex]
    .map(Number)
    .filter((value) => Number.isFinite(value) && value >= 0);
  return Math.floor(Math.max(0, ...anchors)) + intervalBeats;
}

function assertReport(report, { requireStrictCapacity = true } = {}) {
  if (
    !report.ok ||
    report.disk.sampleCount < 3 ||
    report.disk.minAvailableMb < report.disk.minFreeDiskMb ||
    report.disk.maxObservedGrowthMb > report.disk.maxDiskGrowthMb ||
    report.iterationsCompleted !== report.iterationsRequested ||
    report.duplicateRecent ||
    report.outputOpenAfterClose ||
    report.memory.sampleCount < 2 ||
    report.memory.peakRssMb > report.memory.maxRssMb ||
    report.memory.postWarmupGrowthMb > report.memory.maxGrowthMb ||
    report.memory.postWarmupPeakGrowthMb > report.memory.maxGrowthMb ||
    report.memory.stability?.passed !== true ||
    (requireStrictCapacity &&
      (!strictOutputSoakCapacityPassed(
        report.hostCapacity,
        report.hostRuntimeCapacity,
      ) ||
        report.hostRuntimeCapacity.maxConsecutiveBusy >= 3)) ||
    report.microphone?.mode !== "live" ||
    report.microphone?.status !== "running" ||
    report.performance.cpu.averageProcessTreePercent > 200 ||
    report.performance.cpu.longestConsecutiveSamplesOver350 > 2 ||
    (report.performance.decoders.maximum !== null &&
      report.performance.decoders.maximum > 2) ||
    (report.cadenceRequired &&
      report.performance.nativeCadence.sampleCount < 1) ||
    report.performance.coverage?.passed !== true ||
    (report.cadenceRequired &&
      report.performance.nativeCadence.steadySampleCount < 1) ||
    (report.cadenceRequired &&
      report.performance.nativeCadence.transitionSampleCount < 1) ||
    (report.performance.nativeCadence.minimumPlaybackProgressRatio !== null &&
      report.performance.nativeCadence.minimumPlaybackProgressRatio < 0.85) ||
    (report.performance.nativeCadence.maxStalls !== null &&
      report.performance.nativeCadence.maxStalls > 0) ||
    (report.cadenceRequired &&
      report.performance.nativeCadence.invalidVideoOutputPtsGapSampleCount >
        0) ||
    (report.cadenceRequired &&
      report.performance.nativeCadence.invalidProxyCfrContractSampleCount >
        0) ||
    (report.cadenceRequired &&
      report.performance.nativeCadence.unknownSourceFrameRateSampleCount > 0) ||
    (report.cadenceRequired &&
      report.performance.nativeCadence.unmeasuredSourceCadenceSampleCount >
        0) ||
    (report.performance.nativeCadence.minimumSourceCadenceRatio !== null &&
      report.performance.nativeCadence.minimumSourceCadenceRatio <
        1 - sourceCadenceToleranceRatio) ||
    (report.performance.nativeCadence.maximumSourceCadenceRatio !== null &&
      report.performance.nativeCadence.maximumSourceCadenceRatio >
        1 + sourceCadenceToleranceRatio) ||
    (report.performance.nativeCadence.steadyVideoOutputCfrSkipRatio !== null &&
      report.performance.nativeCadence.steadyVideoOutputCfrSkipRatio >
        steadyStateCfrSkipRateLimit) ||
    (report.performance.nativeCadence.transitionVideoOutputCfrSkipRatio !==
      null &&
      report.performance.nativeCadence.transitionVideoOutputCfrSkipRatio >
        transitionCfrSkipRateLimit) ||
    (report.performance.nativeCadence.maximumPlaybackDeficitMs !== null &&
      report.performance.nativeCadence.maximumPlaybackDeficitMs >
        playbackStallLimitMs) ||
    report.performance.nativeCadence.unexpectedMeasurements.length > 0 ||
    report.performance.nativeCadence.unexpectedVideoOutputPtsGapSemantics
      .length > 0 ||
    !report.performance.rendererLongTasks ||
    report.performance.rendererLongTasks.maxDurationMs >
      rendererResponsivenessLimitMs ||
    !report.performance.rendererLongTasks.eventLoopDelay ||
    report.performance.rendererLongTasks.eventLoopDelay.sampleCount < 1 ||
    report.performance.rendererLongTasks.eventLoopDelay.maxDelayMs >
      rendererResponsivenessLimitMs ||
    report.performance.controlReactCommits?.passed !== true ||
    report.performance.commandAck?.local?.passed !== true ||
    report.performance.commandAck?.remote?.passed !== true ||
    report.performance.remoteTransport?.passed !== true ||
    !report.processCleanup.appTreeGone ||
    report.processCleanup.remainingTrackedPids.length > 0 ||
    report.spotifyDesktopEnabled !== false ||
    report.stopped?.mode !== "idle" ||
    report.stopped?.status !== "idle"
  ) {
    throw new Error(`output memory soak failed: ${JSON.stringify(report)}`);
  }
}

function assertStrictInitialCapacity(capacity, allowBusyDiagnostic = false) {
  if (allowBusyDiagnostic) {
    return;
  }
  if (
    capacity.policy !== "aggregate-cpu-v1" ||
    capacity.limit !== 80 ||
    capacity.sampleCount !== 3 ||
    capacity.busy ||
    capacity.overridden
  ) {
    throw new Error(
      `output_soak_requires_clean_host: ${JSON.stringify(capacity)}`,
    );
  }
}

function diagnosticMetadata() {
  return args.allowBusyDiagnostic
    ? {
        acceptedAsReleaseGate: false,
        mode: "user-authorized-busy-host",
        reason:
          "Host-capacity checks were bypassed for diagnostics; this report is not clean-host release evidence.",
      }
    : null;
}

async function initializeProgressFile(progressPath) {
  if (!progressPath) {
    return;
  }

  const absolutePath = path.resolve(root, progressPath);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, "", { mode: 0o600 });
  await fs.chmod(absolutePath, 0o600);
}

async function appendProgress(progressPath, event) {
  if (!progressPath) {
    return;
  }

  const absolutePath = path.resolve(root, progressPath);
  await fs.appendFile(absolutePath, `${JSON.stringify(event)}\n`, {
    mode: 0o600,
  });
  await fs.chmod(absolutePath, 0o600);
}

async function writeReport(reportPath, report) {
  if (!reportPath) {
    return;
  }

  const absolutePath = path.resolve(root, reportPath);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, `${JSON.stringify(report, null, 2)}\n`, {
    mode: 0o600,
  });
  await fs.chmod(absolutePath, 0o600);
}

function diskLimits() {
  return {
    maxDiskGrowthMb: args.maxDiskGrowthMb,
    minFreeDiskMb: args.minFreeDiskMb,
  };
}

function registerSignalHandlers(target) {
  const handlers = new Map();

  for (const signal of ["SIGINT", "SIGTERM"]) {
    const handler = () => {
      abortReason ||= `received ${signal}`;
      killProcessTree(target.pid, "SIGTERM");
    };
    handlers.set(signal, handler);
    process.on(signal, handler);
  }

  return () => {
    for (const [signal, handler] of handlers) {
      process.off(signal, handler);
    }
  };
}

async function delayWithAbort(ms) {
  const deadline = Date.now() + ms;

  while (Date.now() < deadline) {
    throwIfAborted();
    await delay(Math.min(250, deadline - Date.now()));
  }

  throwIfAborted();
}

function redactSecrets(value) {
  return String(value)
    .replaceAll(token, "[remote-token]")
    .replace(/([?&]token=)[^&\s"']+/gu, "$1[remote-token]");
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

async function waitForTrackedProcessesExit(pids, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  let remaining = pids.filter(processExists);

  while (remaining.length && Date.now() < deadline) {
    await delay(50);
    remaining = remaining.filter(processExists);
  }

  return remaining;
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

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cryptoRandomSuffix() {
  return Math.random().toString(36).slice(2).padEnd(12, "0");
}
