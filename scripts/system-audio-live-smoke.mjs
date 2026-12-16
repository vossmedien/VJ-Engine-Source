#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { electronLaunchArgs, root, run } from "./run-command.mjs";
import {
  isOutputDebuggerTarget,
  waitForDebuggerClient,
} from "./electron-cdp-client.mjs";
import { captureMacOutputPlayback } from "./macos-output-window-proof.mjs";
import { resolveNativeCommand } from "./native-tool-command.mjs";
import {
  killProcessTree,
  processTreeRssKb,
  processTreeSnapshot,
} from "./process-guard.mjs";
import {
  isolateSpotifyPlayback,
  restoreSpotifyPlayback,
} from "./spotify-playback-guard.mjs";
import { seedRuntimeVideoLibrary } from "./runtime-video-fixtures.mjs";
import { assertLiveSmokeCapacity } from "./live-smoke-capacity.mjs";
import { parseSystemAudioLiveSmokeArgs } from "./system-audio-live-smoke-options.mjs";

const args = parseSystemAudioLiveSmokeArgs(process.argv.slice(2));
const hostCapacity = assertLiveSmokeCapacity();
const ffmpegCommand = resolveNativeCommand("ffmpeg");
const runtimeRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-system-audio-"),
);
const clickTrackPath = path.join(runtimeRoot, "click-120bpm.wav");
const remotePort = await reserveLoopbackPort();
const debuggingPort = await reserveLoopbackPort();
const token = `system-audio-${randomSuffix()}`;
const outputTail = createTailBuffer();
const memorySamples = [];
const beatSamples = [];
const startedAt = Date.now();
let appClosed = false;
let audioProcess = null;
let audioClosePromise = Promise.resolve(null);
let report = null;
let activeStage = "prepare-runtime";
let spotifyPlayback = {
  pausedForTest: false,
  wasPlaying: false,
  wasRunning: false,
};
let spotifyRestore = null;

await generateClickTrack(clickTrackPath, args.audioDurationSeconds);
const fixtureAssets = await seedRuntimeVideoLibrary({
  assetIdPrefix: "asset_system_audio",
  clipCount: args.clipCount,
  clipDurationSeconds: args.clipDurationSeconds,
  metadata: { beat_sync_live: true, scene_cut_count: 4 },
  runtimeRoot,
  sourceHashPrefix: "system-audio-live",
  titlePrefix: "System Audio Beat Clip",
});

const appProcess = spawn("pnpm", electronLaunchArgs(), {
  cwd: root,
  detached: true,
  env: {
    ...process.env,
    VJ_ENGINE_DATA_DIR: runtimeRoot,
    VJ_ENGINE_REMOTE_BIND_HOST: "127.0.0.1",
    VJ_ENGINE_REMOTE_DEBUGGING_PORT: String(debuggingPort),
    VJ_ENGINE_REMOTE_PORT: String(remotePort),
    VJ_ENGINE_REMOTE_TOKEN: token,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
const appClosePromise = new Promise((resolve) => {
  appProcess.on("close", (code, signal) => {
    appClosed = true;
    resolve({ code, signal });
  });
});

appProcess.stdout.on("data", (chunk) => outputTail.push(chunk));
appProcess.stderr.on("data", (chunk) => outputTail.push(chunk));

try {
  activeStage = "isolate-spotify-playback";
  spotifyPlayback = await isolateSpotifyPlayback();
  activeStage = "wait-for-remote";
  await waitForRemoteReady(remotePort, token, args.startupTimeoutMs);
  await sampleMemory(appProcess.pid, memorySamples);
  activeStage = "prepare-playback";
  await command(remotePort, token, { command: "refresh-library" });
  const playlistStatus = await waitForPlaylist(
    remotePort,
    token,
    args.clipCount,
    args.startupTimeoutMs,
  );
  await command(remotePort, token, {
    command: "set-switch-interval",
    value: args.switchIntervalBeats,
  });
  await command(remotePort, token, {
    command: "set-max-clip-loops",
    value: 1,
  });
  await command(remotePort, token, {
    command: "set-shuffle-enabled",
    enabled: false,
  });
  await command(remotePort, token, {
    command: "set-autoplay-enabled",
    enabled: true,
  });
  const initialClip = playlistStatus.playerState.playlist[0];
  await command(remotePort, token, {
    clipId: initialClip.id,
    command: "play-clip",
  });
  await command(remotePort, token, { command: "open-output" });
  const outputOpenedStatus = await waitForOutputState(
    remotePort,
    token,
    true,
    args.startupTimeoutMs,
  );
  activeStage = "start-system-audio";
  await command(remotePort, token, { command: "start-system-audio" });
  const startupState = await waitForSystemAudioStart(
    remotePort,
    token,
    args.startupTimeoutMs,
  );

  audioProcess = spawn(
    "/usr/bin/afplay",
    ["-v", String(args.volume), clickTrackPath],
    {
      stdio: "ignore",
    },
  );
  audioClosePromise = new Promise((resolve) => {
    audioProcess.on("close", (code, signal) => resolve({ code, signal }));
  });

  activeStage = "detect-stable-beat";
  const stableBeat = await waitForStableBeat({
    appPid: appProcess.pid,
    beatSamples,
    memorySamples,
    port: remotePort,
    timeoutMs: args.beatTimeoutMs,
    token,
  });
  activeStage = "observe-automatic-switches";
  const switchStartStatus = await status(remotePort, token);
  const automaticSwitches = await waitForAutomaticSwitches({
    port: remotePort,
    requiredSwitches: args.requiredAutomaticSwitches,
    startStatus: switchStartStatus,
    timeoutMs: args.switchTimeoutMs,
    token,
  });
  activeStage = "capture-output-playback";
  const outputPlayback = await captureMacOutputPlayback({
    root,
    screenshotPath: args.outputScreenshot,
    timeoutMs: args.startupTimeoutMs,
  });
  activeStage = "capture-visible-countdown";
  const uiCountdown = await captureVisibleCountdown({
    debuggingPort,
    screenshotPath: args.uiScreenshot,
    timeoutMs: args.startupTimeoutMs,
  });
  activeStage = "hold-stable-beat";
  await delay(args.stabilityHoldMs);
  const heldStatus = await status(remotePort, token);
  const heldState = beatClockState(heldStatus);

  await command(remotePort, token, { command: "close-output" });
  const outputClosedStatus = await waitForOutputState(
    remotePort,
    token,
    false,
    args.stopTimeoutMs,
  );
  await command(remotePort, token, { command: "stop-beatclock" });
  const stoppedState = await waitForBeatClockStop(
    remotePort,
    token,
    args.stopTimeoutMs,
  );
  stopAudio(audioProcess);
  const audioCloseResult = await waitForClose(audioClosePromise, 3000);
  const trackedSnapshot = await processTreeSnapshot(appProcess.pid);
  const trackedPids =
    trackedSnapshot?.processes.map((process) => process.pid) ?? [];
  const appCloseResult = await shutdownApp(appProcess, appClosePromise);
  spotifyRestore = await restoreSpotifyPlayback(spotifyPlayback);
  const remainingTrackedPids = trackedPids.filter(processExists);
  const maxConfidence = maximum(beatSamples, "confidence");
  const maxEnergy = maximum(beatSamples, "energy");
  const observedBpms = beatSamples
    .map((sample) => sample.bpm)
    .filter((value) => Number.isFinite(value));

  report = {
    ok: true,
    appCloseResult,
    audioCloseResult,
    beat: {
      detectedBpm: stableBeat.detectedBpm,
      expectedBpm: args.expectedBpm,
      maxConfidence,
      maxEnergy,
      onsetSamples: beatSamples.filter((sample) => sample.onset).length,
      sampleCount: beatSamples.length,
      heldState: compactBeatState(heldState),
      observedMedianBpm: median(observedBpms),
      stableState: stableBeat.state,
      startupState,
      stoppedState,
      visualState: compactVisualState(heldStatus),
    },
    debuggingPort,
    durationMs: Date.now() - startedAt,
    hostCapacity,
    memory: summarizeMemory(memorySamples),
    output: {
      openBeforeTest: Boolean(outputOpenedStatus.playerState?.outputOpen),
      openAfterSwitches: Boolean(heldStatus.playerState?.outputOpen),
      openAfterClose: Boolean(outputClosedStatus.playerState?.outputOpen),
      playback: outputPlayback,
    },
    playback: {
      automaticSwitches,
      fixtureAssetIds: fixtureAssets.map((asset) => asset.assetId),
      initialClipId: initialClip.id,
      playlistCount: playlistStatus.playerState.playlist.length,
      switchIntervalBeats: args.switchIntervalBeats,
    },
    processCleanup: {
      appTreeGone: !processExists(appProcess.pid),
      remainingTrackedPids,
      trackedPidCount: trackedPids.length,
    },
    remotePort,
    runtimePreserved: args.keepData,
    runtimeRoot: args.keepData ? runtimeRoot : null,
    spotifyIsolation: spotifyIsolationReport(spotifyPlayback, spotifyRestore),
    uiCountdown,
  };
  activeStage = "assert-report";
  assertReport(report, args);
  await writeReport(args.reportJson, report);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  stopAudio(audioProcess);
  killProcessTree(appProcess.pid, "SIGTERM");
  await waitForClose(appClosePromise, 3000);
  spotifyRestore ??= await restoreSpotifyPlayback(spotifyPlayback);
  const failedReport = {
    ok: false,
    activeStage,
    abortReason: error instanceof Error ? error.message : String(error),
    appClosed,
    beatSamples: beatSamples.slice(-24),
    hostCapacity,
    memory: summarizeMemory(memorySamples),
    outputTail: redact(outputTail.value(), token),
    remotePort,
    runtimePreserved: true,
    runtimeRoot,
    spotifyIsolation: spotifyIsolationReport(spotifyPlayback, spotifyRestore),
    stack:
      error instanceof Error
        ? redact(error.stack ?? error.message, token)
        : undefined,
  };
  report = failedReport;
  await writeReport(args.reportJson, failedReport);
  console.error(JSON.stringify(failedReport, null, 2));
  process.exitCode = 1;
} finally {
  stopAudio(audioProcess);
  killProcessTree(appProcess.pid, "SIGKILL");
  spotifyRestore ??= await restoreSpotifyPlayback(spotifyPlayback);

  if (!args.keepData && report?.ok) {
    await fs.rm(runtimeRoot, { force: true, recursive: true });
  }
}

async function generateClickTrack(outputPath, durationSeconds) {
  await run(
    ffmpegCommand,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `aevalsrc=(0.72*cos(2*PI*70*t)*exp(-18*mod(t\\,0.5)))+(0.055*sin(2*PI*220*t))+(0.035*sin(2*PI*440*t)):s=48000:d=${durationSeconds}`,
      "-c:a",
      "pcm_s16le",
      outputPath,
    ],
    { stdio: "ignore", timeoutMs: 30_000 },
  );
}

async function waitForRemoteReady(port, authToken, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    try {
      const payload = await status(port, authToken);

      if (payload.ok && payload.remote?.enabled) {
        return;
      }
    } catch {
      // App is still starting.
    }

    await delay(200);
  }

  throw new Error("remote server did not become ready");
}

async function waitForPlaylist(port, authToken, minimum, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const payload = await status(port, authToken);
    const playlist = payload.playerState?.playlist;

    if (Array.isArray(playlist) && playlist.length >= minimum) {
      return payload;
    }

    await command(port, authToken, { command: "refresh-library" });
    await delay(200);
  }

  throw new Error(`playlist did not reach ${minimum} clips`);
}

async function waitForOutputState(port, authToken, open, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const payload = await status(port, authToken);

    if (Boolean(payload.playerState?.outputOpen) === open) {
      return payload;
    }

    await delay(100);
  }

  throw new Error(`output window did not become ${open ? "open" : "closed"}`);
}

async function waitForSystemAudioStart(port, authToken, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const state = beatClockState(await status(port, authToken));

    if (state?.status === "error") {
      throw new Error(
        `system audio failed: ${state.message ?? "unknown error"}`,
      );
    }

    if (state?.mode === "system" && state.status === "running") {
      return compactBeatState(state);
    }

    await delay(100);
  }

  throw new Error("system audio helper did not reach running state");
}

async function waitForStableBeat({
  appPid,
  beatSamples: samples,
  memorySamples: rssSamples,
  port,
  timeoutMs,
  token: authToken,
}) {
  const deadline = Date.now() + timeoutMs;
  let consecutiveStableSamples = 0;

  while (Date.now() < deadline) {
    const state = beatClockState(await status(port, authToken));

    if (state?.status === "error") {
      throw new Error(
        `system audio failed: ${state.message ?? "unknown error"}`,
      );
    }

    if (state) {
      const sample = compactBeatState(state);
      samples.push(sample);
      const bpm = Number(sample.bpm);
      const stable =
        Number.isFinite(bpm) &&
        Math.abs(bpm - args.expectedBpm) <= args.maxBpmError &&
        Number(sample.confidence) >= args.minConfidence;
      consecutiveStableSamples = stable ? consecutiveStableSamples + 1 : 0;

      if (consecutiveStableSamples >= args.requiredStableSamples) {
        return {
          detectedBpm: median(
            samples
              .slice(-args.requiredStableSamples)
              .map((stableSample) => stableSample.bpm)
              .filter((value) => Number.isFinite(value)),
          ),
          state: sample,
        };
      }
    }

    if (samples.length % 5 === 0) {
      await sampleMemory(appPid, rssSamples);
    }

    await delay(args.pollMs);
  }

  throw new Error("stable system-audio beat was not detected before timeout");
}

async function waitForAutomaticSwitches({
  port,
  requiredSwitches,
  startStatus,
  timeoutMs,
  token: authToken,
}) {
  const deadline = Date.now() + timeoutMs;
  const events = [];
  const startVisual = startStatus.playerState?.visual ?? {};
  const startingClip = selectedClip(startStatus.playerState);
  let lastClipId = startingClip?.id ?? null;
  let lastSwitchCount = Number(startVisual.switchCount ?? 0);
  let expectedBeat = Number(startVisual.nextSwitchBeat ?? 0);

  while (Date.now() < deadline) {
    const payload = await status(port, authToken);
    const visual = payload.playerState?.visual ?? {};
    const switchCount = Number(visual.switchCount ?? 0);

    if (switchCount > lastSwitchCount) {
      const clip = selectedClip(payload.playerState);
      const lastSwitchBeat = Number(visual.lastSwitchBeat ?? 0);
      events.push({
        boundaryErrorBeats: round(Math.abs(lastSwitchBeat - expectedBeat)),
        clipId: clip?.id ?? null,
        expectedBeat,
        lastSwitchBeat,
        outputOpen: Boolean(payload.playerState?.outputOpen),
        previousClipId: lastClipId,
        switchCount,
        title: clip?.title ?? null,
      });
      lastClipId = clip?.id ?? null;
      lastSwitchCount = switchCount;
      expectedBeat = Number(visual.nextSwitchBeat ?? expectedBeat);

      if (events.length >= requiredSwitches) {
        return {
          events,
          startClipId: startingClip?.id ?? null,
          startSwitchCount: Number(startVisual.switchCount ?? 0),
          switchCountDelta: switchCount - Number(startVisual.switchCount ?? 0),
        };
      }
    }

    await delay(100);
  }

  throw new Error(
    `only observed ${events.length} automatic scheduler switches`,
  );
}

async function waitForBeatClockStop(port, authToken, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const state = beatClockState(await status(port, authToken));

    if (state?.mode === "idle" && state.status === "idle") {
      return compactBeatState(state);
    }

    await delay(100);
  }

  throw new Error("beat clock did not stop cleanly");
}

async function command(port, authToken, payload) {
  const response = await fetch(
    remoteUrl(port, authToken, "/api/remote/command"),
    {
      body: JSON.stringify(payload),
      headers: { "content-type": "application/json" },
      method: "POST",
    },
  );
  const json = await response.json();

  if (!response.ok || json.ok === false) {
    throw new Error(`remote command failed (${response.status})`);
  }

  return json;
}

async function status(port, authToken) {
  const response = await fetch(
    remoteUrl(port, authToken, "/api/remote/status"),
  );
  const json = await response.json();

  if (!response.ok || json.ok === false) {
    throw new Error(`remote status failed (${response.status})`);
  }

  return json;
}

function beatClockState(payload) {
  return payload?.beatClockState ?? null;
}

function compactBeatState(state) {
  return {
    bands: state?.bands ?? null,
    bpm: finiteOrNull(state?.bpm),
    confidence: finiteOrZero(state?.confidence),
    energy: finiteOrZero(state?.energy),
    message: String(state?.message ?? ""),
    mode: String(state?.mode ?? ""),
    onset: Boolean(state?.onset),
    phase: finiteOrZero(state?.phase),
    status: String(state?.status ?? ""),
  };
}

function compactVisualState(payload) {
  const visual = payload?.playerState?.visual;

  return {
    bpm: finiteOrNull(visual?.frame?.bpm),
    confidence: finiteOrZero(visual?.frame?.confidence),
    nextSwitchBeat: finiteOrNull(visual?.nextSwitchBeat),
    status: String(visual?.status ?? ""),
    switchCount: finiteOrZero(visual?.switchCount),
  };
}

function selectedClip(playerState) {
  const clipId =
    playerState?.layers?.[playerState.activeLayer]?.clipId ??
    playerState?.selectedClipId;
  return playerState?.playlist?.find((clip) => clip.id === clipId) ?? null;
}

async function sampleMemory(pid, samples) {
  const rssKb = await processTreeRssKb(pid);

  if (rssKb !== null) {
    samples.push({ atMs: Date.now(), rssMb: round(rssKb / 1024) });
  }
}

function summarizeMemory(samples) {
  const values = samples.map((sample) => sample.rssMb);
  return {
    endRssMb: values.at(-1) ?? 0,
    peakRssMb: values.length ? Math.max(...values) : 0,
    sampleCount: samples.length,
    startRssMb: values.at(0) ?? 0,
  };
}

function assertReport(result, options) {
  const bpm = Number(result.beat.detectedBpm);
  const switchEvents = result.playback.automaticSwitches.events;
  const switchedClipIds = [
    result.playback.automaticSwitches.startClipId,
    ...switchEvents.map((event) => event.clipId),
  ];

  if (
    !result.ok ||
    !Number.isFinite(bpm) ||
    Math.abs(bpm - options.expectedBpm) > options.maxBpmError ||
    result.beat.maxConfidence < options.minConfidence ||
    result.beat.maxEnergy <= 0 ||
    !isStableBeatState(result.beat.heldState, options) ||
    result.beat.visualState.status !== "locked" ||
    result.beat.visualState.nextSwitchBeat === null ||
    result.playback.playlistCount !== options.clipCount ||
    result.playback.automaticSwitches.switchCountDelta <
      options.requiredAutomaticSwitches ||
    switchEvents.length < options.requiredAutomaticSwitches ||
    switchEvents.some(
      (event) =>
        !event.clipId ||
        event.clipId === event.previousClipId ||
        event.boundaryErrorBeats > 0.5,
    ) ||
    new Set(switchedClipIds).size < options.requiredAutomaticSwitches + 1 ||
    !result.output.openBeforeTest ||
    !result.output.openAfterSwitches ||
    switchEvents.some((event) => !event.outputOpen) ||
    result.output.openAfterClose ||
    !result.output.playback.changed ||
    !result.output.playback.screenshotPath ||
    result.output.playback.currentBytes <= 10_000 ||
    !result.uiCountdown.visible ||
    !result.uiCountdown.progressed ||
    !result.uiCountdown.screenshotPath ||
    !result.spotifyIsolation.restored ||
    !result.processCleanup.appTreeGone ||
    result.processCleanup.remainingTrackedPids.length > 0 ||
    result.beat.stoppedState.mode !== "idle" ||
    result.beat.stoppedState.bpm !== null ||
    result.beat.stoppedState.confidence !== 0
  ) {
    throw new Error(
      `system audio live smoke failed: ${JSON.stringify(result)}`,
    );
  }
}

function spotifyIsolationReport(playback, restore) {
  return {
    pausedForTest: Boolean(playback.pausedForTest),
    restoreReason: String(restore?.reason ?? "not-restored"),
    restored: Boolean(restore?.restored),
    wasPlaying: Boolean(playback.wasPlaying),
    wasRunning: Boolean(playback.wasRunning),
  };
}

async function captureVisibleCountdown({
  debuggingPort,
  screenshotPath,
  timeoutMs,
}) {
  const client = await waitForDebuggerClient({
    port: debuggingPort,
    predicate: (target) => !isOutputDebuggerTarget(target),
    timeoutMs,
  });

  try {
    await client.send("Runtime.enable");
    await client.send("Page.enable");
    const initial = await waitForCountdownSnapshot(client, timeoutMs);
    const changeDeadline = Date.now() + Math.min(timeoutMs, 2000);
    let current = initial;
    while (current.text === initial.text && Date.now() < changeDeadline) {
      await delay(100);
      current = await countdownSnapshot(client);
    }
    const screenshot = await client.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
    });
    const writtenScreenshotPath = await writeScreenshot(
      screenshotPath,
      screenshot?.data,
    );

    return {
      current,
      initial,
      progressed:
        Boolean(current.parsed && initial.parsed) &&
        (current.text !== initial.text ||
          current.beatsRemaining < initial.beatsRemaining ||
          current.secondsRemaining < initial.secondsRemaining ||
          current.progress > initial.progress),
      screenshotPath: writtenScreenshotPath,
      visible: Boolean(initial.visible && current.visible),
    };
  } finally {
    client.close();
  }
}

async function waitForCountdownSnapshot(client, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const snapshot = await countdownSnapshot(client);

    if (snapshot.visible && snapshot.parsed && snapshot.beatsRemaining > 0) {
      return snapshot;
    }

    await delay(100);
  }

  throw new Error("visible live countdown did not become ready");
}

async function countdownSnapshot(client) {
  const evaluation = await client.send("Runtime.evaluate", {
    expression: `(() => {
      const root = document.querySelector(".live-countdown");
      root?.scrollIntoView({ block: "center", inline: "nearest" });
      const value = root?.querySelector("strong")?.textContent?.trim() ?? "";
      const progressValue = root?.querySelector(":scope > i")?.style.transform ?? "";
      const rect = root?.getBoundingClientRect();
      const style = root ? getComputedStyle(root) : null;
      const progress = Number(progressValue.match(/scaleX\\(([^)]+)\\)/)?.[1] ?? 0);
      return {
        progress,
        text: value,
        visible: Boolean(
          root && rect && rect.width > 0 && rect.height > 0 &&
          style?.display !== "none" && style?.visibility !== "hidden" &&
          rect.bottom > 0 && rect.top < innerHeight
        ),
      };
    })()`,
    returnByValue: true,
  });

  const raw = evaluation?.result?.value ?? {
    progress: 0,
    text: "",
    visible: false,
  };

  return { ...raw, ...parseCountdownText(raw.text) };
}

function parseCountdownText(value) {
  const match = String(value ?? "").match(/^(\d+)\s+Beats\s+[·.]\s+(.+)$/u);
  const time = match?.[2] ?? "";
  const minuteTime = time.match(/^(\d+):(\d{2})$/);
  const secondTime = time.match(/^(\d+)s$/);

  return {
    beatsRemaining: Number(match?.[1] ?? 0),
    parsed: Boolean(match && (minuteTime || secondTime)),
    secondsRemaining: minuteTime
      ? Number(minuteTime[1]) * 60 + Number(minuteTime[2])
      : Number(secondTime?.[1] ?? 0),
  };
}

async function writeScreenshot(screenshotPath, base64Data) {
  if (!screenshotPath || !base64Data) {
    return null;
  }

  const absolutePath = path.resolve(root, screenshotPath);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, Buffer.from(base64Data, "base64"), {
    mode: 0o600,
  });
  await fs.chmod(absolutePath, 0o600);
  return path.relative(root, absolutePath);
}

function isStableBeatState(state, options) {
  const bpm = Number(state?.bpm);
  return (
    Number.isFinite(bpm) &&
    Math.abs(bpm - options.expectedBpm) <= options.maxBpmError + 0.25 &&
    Number(state?.confidence) >= options.minConfidence
  );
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

function stopAudio(child) {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
  }
}

function waitForClose(closePromise, timeoutMs) {
  return Promise.race([closePromise, delay(timeoutMs).then(() => null)]);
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

function remoteUrl(port, authToken, pathname) {
  const url = new URL(`http://127.0.0.1:${port}${pathname}`);
  url.searchParams.set("token", authToken);
  return url;
}

async function writeReport(reportPath, payload) {
  if (!reportPath) {
    return;
  }

  const absolutePath = path.resolve(root, reportPath);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, `${JSON.stringify(payload, null, 2)}\n`, {
    mode: 0o600,
  });
  await fs.chmod(absolutePath, 0o600);
}

function maximum(samples, key) {
  const values = samples
    .map((sample) => Number(sample[key]))
    .filter(Number.isFinite);
  return values.length ? Math.max(...values) : 0;
}

function median(values) {
  if (!values.length) {
    return null;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return round(
    sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle],
  );
}

function finiteOrNull(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function finiteOrZero(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function round(value) {
  return Math.round(Number(value) * 10) / 10;
}

function randomSuffix() {
  return Math.random().toString(36).slice(2).padEnd(12, "0");
}

function redact(value, secret) {
  return String(value ?? "").replaceAll(secret, "[REDACTED]");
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
