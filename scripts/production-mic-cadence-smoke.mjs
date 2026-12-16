#!/usr/bin/env node
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
  isOutputDebuggerTarget,
  waitForDebuggerClient,
} from "./electron-cdp-client.mjs";
import { captureMacOutputPlayback } from "./macos-output-window-proof.mjs";
import { killProcessTree, processTreeSnapshot } from "./process-guard.mjs";
import {
  assertProductionMicCadenceReport,
  waitForNativeCadence,
  waitForNativeDecoderState,
} from "./production-cadence-policy.mjs";
import {
  readLongTaskProbe,
  startControlLongTaskProbe,
} from "./renderer-performance-probe.mjs";
import {
  captureRemoteTransportSnapshot,
  measureLocalCommandAcks,
  measureRemoteCommandAcks,
  openRemoteTransportObserver,
  summarizeRemoteTransport,
} from "./runtime-command-probe.mjs";
import { summarizeCpuPerformance } from "./runtime-performance-summary.mjs";
import { electronLaunchArgs, root } from "./run-command.mjs";
import {
  assertLiveSmokeCapacity,
  monitorRuntimeCpu,
} from "./live-smoke-capacity.mjs";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`Usage: node scripts/production-mic-cadence-smoke.mjs

Runs the strict production microphone/runtime gate. A passing report requires
the AVFoundation native output engine, measured source cadence and CFR PTS
acquisition-gap data, the 1-2-1 decoder lifecycle, renderer responsiveness,
command acknowledgements, remote transport delivery, moving-window proof and
clean process shutdown.

Environment:
  VJ_ENGINE_DATA_DIR=<runtime>       Runtime with at least five unique clips.
  VJ_ENGINE_APP_EXECUTABLE=<path>   Diagnose an installed app executable.
  VJ_ENGINE_ELECTRON_PACKAGE=<pkg>  Diagnose the project with another Electron.

Installed legacy apps may be diagnosed, but a legacy protocol cannot satisfy
the current native release gate and must not be called an apples-to-apples
baseline.`);
  process.exit(0);
}

const hostCapacity = assertLiveSmokeCapacity();
const cpuMonitor = monitorRuntimeCpu();

const runtimeRoot = path.resolve(
  process.env.VJ_ENGINE_DATA_DIR ??
    path.join(os.homedir(), "Library/Application Support/vj-engine/runtime"),
);
const reportPath = path.join(
  root,
  "outputs/smokes/production-mic-cadence.report.json",
);
const screenshotPath = "outputs/smokes/production-mic-cadence.png";
const remotePort = await reserveLoopbackPort();
const debuggingPort = await reserveLoopbackPort();
const token = `production-mic-${Date.now().toString(36)}`;
const bareVideoMode = process.env.VJ_ENGINE_CADENCE_BARE_VIDEO === "1";
const busyDiagnostic = process.env.VJ_ENGINE_ALLOW_BUSY_LIVE_SMOKE === "1";
const performanceProbeTimeoutMs = busyDiagnostic ? 30_000 : 2_000;
const outputTail = [];
const memorySamples = [];
const cpuSamples = [];
let measuredCadence = null;
let proxyContract = null;
let controlDebugger = null;
let transportObserver = null;
let stage = "launch";
const electronPackage = process.env.VJ_ENGINE_ELECTRON_PACKAGE?.trim();
const appExecutable = process.env.VJ_ENGINE_APP_EXECUTABLE?.trim();
if (electronPackage && appExecutable) {
  throw new Error(
    "set only one of VJ_ENGINE_ELECTRON_PACKAGE or VJ_ENGINE_APP_EXECUTABLE",
  );
}
const macosLaunchArgs =
  process.platform === "darwin"
    ? ["-ApplePersistenceIgnoreState", "YES", "-NSQuitAlwaysKeepsWindows", "NO"]
    : [];
const launchCommand = appExecutable || "pnpm";
const launchArgs = appExecutable
  ? macosLaunchArgs
  : electronPackage
    ? ["dlx", electronPackage, root, ...macosLaunchArgs]
    : electronLaunchArgs();

const appProcess = spawn(launchCommand, launchArgs, {
  cwd: root,
  detached: true,
  env: {
    ...process.env,
    VJ_ENGINE_DATA_DIR: runtimeRoot,
    VJ_ENGINE_NATIVE_FRAME_PROBE: "1",
    VJ_ENGINE_REMOTE_BIND_HOST: "127.0.0.1",
    VJ_ENGINE_REMOTE_DEBUGGING_PORT: String(debuggingPort),
    VJ_ENGINE_REMOTE_PORT: String(remotePort),
    VJ_ENGINE_REMOTE_TOKEN: token,
    VJ_ENGINE_SPOTIFY_DESKTOP: "0",
    VJ_ENGINE_TRACK_PREGEN_DISCOVERY: "0",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
const appClosePromise = new Promise((resolve) => {
  appProcess.on("close", (code, signal) => resolve({ code, signal }));
});

for (const stream of [appProcess.stdout, appProcess.stderr]) {
  stream.on("data", (chunk) => {
    outputTail.push(chunk.toString());
    while (outputTail.join("").length > 12_000) outputTail.shift();
  });
}

try {
  stage = "remote-ready";
  await waitForRemoteReady(20_000);
  await command({ command: "refresh-library" });
  const ready = await waitForPlaylist(5, 20_000);
  const playlist = ready.playerState.playlist;
  const uniqueAssets = new Set(playlist.map((clip) => clip.assetId ?? clip.id));
  stage = "proxy-contract";
  proxyContract = await verifyPlaylistProxyContracts(playlist);

  stage = "prepare-playback";
  await command({ command: "set-autoplay-enabled", enabled: false });
  await command({ command: "set-shuffle-enabled", enabled: true });
  await sampleMemory();

  stage = "microphone";
  await command({ command: "start-live" });
  const microphone = await waitForMicrophone(20_000);

  stage = "output";
  await command({ command: "open-output" });
  await waitForOutput(true, 20_000);
  const nativeCadence = await waitForNativeCadence({
    decoderPhase: "steady",
    layerKey: "A",
    runtimeRoot,
    timeoutMs: 30_000,
  });
  const cadence = nativeCadence ?? (await measureCadence(20_000));
  measuredCadence = cadence;
  await sampleResources();
  const steadyDecoders = nativeCadence
    ? await waitForNativeDecoderState({
        expected: { count: 1, maximum: 1 },
        runtimeRoot,
        timeoutMs: 5_000,
      })
    : null;
  let nativeTransitionCadence = null;
  let transitionDecoders = null;
  let settledDecoders = null;
  if (nativeCadence) {
    const transitionProbe = waitForNativeDecoderState({
      expected: { count: 2, maximum: 2, phase: "transition" },
      runtimeRoot,
      timeoutMs: 5_000,
    });
    const transitionBase = await status();
    const beatIndex = nextControlledSwitchBeat(transitionBase);
    await command({
      beatIndex,
      command: "trigger-scheduler-switch",
      confidence: 0.99,
      crossfadeMs: 8_000,
      nextSwitchBeat: beatIndex + 16,
      reason: "production cadence transition probe",
    });
    transitionDecoders = await transitionProbe;
    await waitForActiveLayer("B", 10_000);
    nativeTransitionCadence = await waitForNativeCadence({
      decoderPhase: "transition",
      layerKey: "B",
      minimumElapsedSeconds: 2.8,
      runtimeRoot,
      timeoutMs: 30_000,
    });
    if (!nativeTransitionCadence) {
      throw new Error("native output deck B did not sustain media progression");
    }
    settledDecoders = await waitForNativeDecoderState({
      expected: { count: 1, maximum: 2, phase: "settled" },
      runtimeRoot,
      timeoutMs: 12_000,
    });
  }
  await sampleResources();

  stage = "performance-probes";
  controlDebugger = await startControlLongTaskProbe({
    port: debuggingPort,
    timeoutMs: busyDiagnostic ? 120_000 : 20_000,
  });
  transportObserver = await openRemoteTransportObserver({
    clientCount: 1,
    socketUrl: remoteSocketUrl(),
    timeoutMs: busyDiagnostic ? 30_000 : 5_000,
  });
  const transportStatusBefore = await status();
  const transportBefore = captureRemoteTransportSnapshot(
    transportStatusBefore.remote,
    transportObserver.snapshot(),
  );
  const localCommandAck = await measureLocalCommandAcks(controlDebugger, {
    timeoutMs: performanceProbeTimeoutMs,
  });
  const remoteCommandAck = await measureRemoteCommandAcks({
    commandUrl: remoteUrl("/api/remote/command"),
    statusUrl: remoteUrl("/api/remote/status"),
    timeoutMs: performanceProbeTimeoutMs,
  });
  await delay(1_000);
  const transportStatusAfter = await status();
  const transportAfter = captureRemoteTransportSnapshot(
    transportStatusAfter.remote,
    transportObserver.snapshot(),
  );
  const remoteTransport = summarizeRemoteTransport(
    transportBefore,
    transportAfter,
  );
  const rendererLongTasks = await readLongTaskProbe(controlDebugger);
  await transportObserver.close();
  transportObserver = null;
  const playback = await captureMacOutputPlayback({
    root,
    screenshotPath,
    timeoutMs: 20_000,
    windowName: nativeCadence ? "VJ Engine Native Output" : "VJ Engine Output",
  });
  const runningSnapshot = await processTreeSnapshot(appProcess.pid);
  await sampleResources();
  const runningStatus = await status();

  stage = "shutdown";
  const hostRuntimeCapacity = await cpuMonitor.finish();
  if (!hostRuntimeCapacity.ok) {
    throw new Error(
      `production_mic_foreign_cpu_or_measurement_failure: ${JSON.stringify(hostRuntimeCapacity)}`,
    );
  }
  await command({ command: "close-output" });
  await waitForOutput(false, 5000);
  await command({ command: "stop-beatclock" });
  const stopped = await waitForBeatClockStop(5000);
  const trackedPids = runningSnapshot?.processes.map((item) => item.pid) ?? [];
  const appClose = await shutdownApp();
  const remainingPids = trackedPids.filter(processExists);
  const report = {
    ok: true,
    appClose,
    appExecutable: appExecutable ?? null,
    bareVideoMode,
    cadence,
    electronPackage: electronPackage ?? "project",
    hostCapacity,
    hostRuntimeCapacity,
    outputEngine: nativeCadence ? "avfoundation" : "electron",
    microphone,
    memory: {
      peakRssMb: Math.max(...memorySamples, 0),
      samples: memorySamples,
    },
    performance: {
      commandAck: {
        local: localCommandAck,
        remote: remoteCommandAck,
      },
      cpu: {
        ...summarizeCpuPerformance(cpuSamples),
        samples: cpuSamples,
      },
      decoders: {
        settled: settledDecoders,
        steady: steadyDecoders,
        transition: transitionDecoders,
      },
      remoteTransport,
      rendererLongTasks,
    },
    output: playback,
    nativeTransitionCadence,
    player: {
      activeLayer: runningStatus.playerState?.activeLayer,
      crossfade: runningStatus.playerState?.crossfade,
      playing: runningStatus.playerState?.playing,
      selectedClipId: runningStatus.playerState?.selectedClipId,
    },
    playlist: {
      count: playlist.length,
      titles: playlist.map((clip) => clip.title),
      uniqueAssetCount: uniqueAssets.size,
    },
    proxyContract,
    processCleanup: {
      appTreeGone: !processExists(appProcess.pid),
      remainingPids,
    },
    runtimeRoot,
    runtimeWorkers:
      runningSnapshot?.processes
        .filter((item) => ["ffmpeg", "ffprobe", "python"].includes(item.kind))
        .map((item) => item.kind) ?? [],
    spotifyDesktopEnabled: false,
    stopped,
  };

  assertProductionMicCadenceReport(report);
  await writeReport(report);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  const report = {
    ok: false,
    stage,
    error: error instanceof Error ? error.message : String(error),
    measuredCadence,
    proxyContract,
    hostCapacity,
    hostRuntimeCapacity: await cpuMonitor.finish(),
    outputTail: outputTail.join("").replaceAll(token, "[redacted]"),
    runtimeRoot,
  };
  await writeReport(report);
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await cpuMonitor.finish();
  if (transportObserver) {
    await transportObserver.close().catch(() => undefined);
  }
  controlDebugger?.close();
  killProcessTree(appProcess.pid, "SIGKILL");
}

async function measureCadence(timeoutMs) {
  const client = await waitForDebuggerClient({
    port: debuggingPort,
    predicate: isOutputDebuggerTarget,
    timeoutMs,
  });

  try {
    await client.send("Runtime.enable");
    const evaluation = await client.send(
      "Runtime.evaluate",
      {
        awaitPromise: true,
        expression: `(async () => {
        const snapshot = (candidate) => {
          const rect = candidate.getBoundingClientRect();
          const style = getComputedStyle(candidate);
          const layer = candidate.closest(".video-layer");
          return {
            className: candidate.className,
            currentTime: candidate.currentTime,
            duration: candidate.duration,
            ended: candidate.ended,
            error: candidate.error?.message ?? null,
            height: rect.height,
            layerClassName: layer?.className ?? null,
            layerOpacity: layer ? Number(getComputedStyle(layer).opacity) : null,
            networkState: candidate.networkState,
            opacity: Number(style.opacity || 0),
            paused: candidate.paused,
            readyState: candidate.readyState,
            src: candidate.currentSrc || candidate.src,
            width: rect.width,
          };
        };
        const canvas = document.createElement("canvas");
        const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
        const debugInfo = gl?.getExtension("WEBGL_debug_renderer_info") ?? null;
        const gpu = gl ? {
          renderer: gl.getParameter(gl.RENDERER),
          unmaskedRenderer: debugInfo
            ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
            : null,
          unmaskedVendor: debugInfo
            ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL)
            : null,
          vendor: gl.getParameter(gl.VENDOR),
        } : null;
        const deadline = performance.now() + 10000;
        let video = null;
        while (performance.now() < deadline) {
          video = [...document.querySelectorAll("video")]
            .filter((candidate) => {
              const state = snapshot(candidate);
              return state.width > 0 && state.height > 0 &&
                state.opacity > 0.01 && state.layerOpacity > 0.01 &&
                state.readyState >= 2 &&
                !state.paused;
            })
            .sort((left, right) => snapshot(right).opacity - snapshot(left).opacity)[0] ?? null;
          if (video) break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (!video) {
          return {
            error: "no playing output video",
            videos: [...document.querySelectorAll("video")].map(snapshot),
          };
        }
        const initialVideo = snapshot(video);
        if (${JSON.stringify(bareVideoMode)}) {
          video.removeAttribute("class");
          video.style.cssText = [
            "background:#000",
            "border:0",
            "display:block",
            "filter:none",
            "height:100vh",
            "inset:0",
            "margin:0",
            "object-fit:cover",
            "opacity:1",
            "position:fixed",
            "transform:none",
            "transition:none",
            "width:100vw",
          ].join(";");
          document.body.replaceChildren(video);
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
        const quality = () => video.getVideoPlaybackQuality?.() ?? {
          droppedVideoFrames: video.webkitDroppedFrameCount ?? 0,
          totalVideoFrames: video.webkitDecodedFrameCount ?? 0,
        };
        const startQuality = quality();
        const startedAt = performance.now();
        const mediaTimeStartedAt = video.currentTime;
        let callbacks = 0;
        await new Promise((resolve) => {
          let done = false;
          const finish = () => {
            if (!done) {
              done = true;
              resolve();
            }
          };
          const onFrame = () => {
            callbacks += 1;
            if (performance.now() - startedAt >= 3000) return finish();
            video.requestVideoFrameCallback(onFrame);
          };
          if (typeof video.requestVideoFrameCallback === "function") {
            video.requestVideoFrameCallback(onFrame);
          }
          setTimeout(finish, 3500);
        });
        const elapsedSeconds = (performance.now() - startedAt) / 1000;
        const mediaTimeAdvanceSeconds = Math.max(
          0,
          video.currentTime - mediaTimeStartedAt,
        );
        const endQuality = quality();
        const decodedFrames = Math.max(
          0,
          endQuality.totalVideoFrames - startQuality.totalVideoFrames,
        );
        const droppedFrames = Math.max(
          0,
          endQuality.droppedVideoFrames - startQuality.droppedVideoFrames,
        );
        const style = getComputedStyle(video);
        return {
          callbacks,
          decodedFrames,
          droppedFrames,
          droppedRatio: decodedFrames ? droppedFrames / decodedFrames : 0,
          elapsedSeconds,
          filter: style.filter,
          gpu,
          page: {
            devicePixelRatio: window.devicePixelRatio,
            hidden: document.hidden,
            innerHeight: window.innerHeight,
            innerWidth: window.innerWidth,
            visibilityState: document.visibilityState,
          },
          paused: video.paused,
          mediaTimeAdvanceSeconds,
          playbackProgressRatio: elapsedSeconds > 0
            ? mediaTimeAdvanceSeconds / elapsedSeconds
            : 0,
          playbackDeficitMs: Math.max(
            0,
            (elapsedSeconds - mediaTimeAdvanceSeconds) * 1000,
          ),
          playbackRate: video.playbackRate,
          presentedFps: (callbacks || decodedFrames) / elapsedSeconds,
          readyState: video.readyState,
          initialVideo,
          transform: style.transform,
          videos: [...document.querySelectorAll("video")].map(snapshot),
        };
        })()`,
        returnByValue: true,
      },
      30_000,
    );
    const value = evaluation?.result?.value;
    if (
      evaluation?.exceptionDetails ||
      value?.error ||
      !Number.isFinite(value?.presentedFps)
    ) {
      const detail =
        value ??
        evaluation?.exceptionDetails?.exception?.description ??
        evaluation?.exceptionDetails?.text ??
        "missing result";
      throw new Error(
        `output cadence measurement failed: ${JSON.stringify(detail)}`,
      );
    }
    return {
      ...value,
      droppedRatio: round(value.droppedRatio),
      elapsedSeconds: round(value.elapsedSeconds),
      mediaTimeAdvanceSeconds: round(value.mediaTimeAdvanceSeconds),
      playbackProgressRatio: round(value.playbackProgressRatio),
      playbackDeficitMs: round(value.playbackDeficitMs),
      presentedFps: round(value.presentedFps),
    };
  } finally {
    client.close();
  }
}

async function waitForActiveLayer(layer, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const playerState = (await status()).playerState;
    if (playerState?.activeLayer === layer) return;
    await delay(100);
  }
  throw new Error(`player did not switch to layer ${layer}`);
}

async function waitForRemoteReady(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const payload = await status();
      if (payload.ok && payload.remote?.enabled) return payload;
    } catch {
      // Electron is still starting.
    }
    await delay(200);
  }
  throw new Error("remote server did not become ready");
}

async function waitForPlaylist(minimum, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const payload = await status();
    if (payload.playerState?.playlist?.length >= minimum) return payload;
    await command({ command: "refresh-library" });
    await delay(200);
  }
  throw new Error(`playlist did not reach ${minimum} clips`);
}

async function waitForMicrophone(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = (await status()).beatClockState;
    if (state?.status === "error" || state?.status === "permission-denied") {
      throw new Error(`microphone failed: ${state.message ?? state.status}`);
    }
    if (state?.mode === "live" && state.status === "running") {
      return {
        confidence: round(state.confidence),
        energy: round(state.energy),
        mode: state.mode,
        status: state.status,
      };
    }
    await delay(100);
  }
  throw new Error("microphone did not start");
}

async function waitForOutput(open, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (Boolean((await status()).playerState?.outputOpen) === open) return;
    await delay(100);
  }
  throw new Error(`output window did not become ${open ? "open" : "closed"}`);
}

async function waitForBeatClockStop(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = (await status()).beatClockState;
    if (state?.mode === "idle" && state.status === "idle") {
      return { mode: state.mode, status: state.status };
    }
    await delay(100);
  }
  throw new Error("beat clock did not stop");
}

async function command(payload) {
  const response = await fetch(remoteUrl("/api/remote/command"), {
    body: JSON.stringify(payload),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  const value = await response.json();
  if (!response.ok || value.ok === false)
    throw new Error("remote command failed");
  return value;
}

async function status() {
  const response = await fetch(remoteUrl("/api/remote/status"));
  const value = await response.json();
  if (!response.ok || value.ok === false)
    throw new Error("remote status failed");
  return value;
}

function nextControlledSwitchBeat(payload) {
  const visual = payload?.playerState?.visual;
  const anchors = [visual?.lastSwitchBeat, visual?.frame?.beatIndex]
    .map(Number)
    .filter((value) => Number.isFinite(value) && value >= 0);
  return Math.floor(Math.max(0, ...anchors)) + 16;
}

async function verifyPlaylistProxyContracts(playlist) {
  const uniqueClips = new Map();
  for (const clip of playlist) {
    const assetId = String(clip.assetId ?? "");
    if (/^[a-zA-Z0-9_-]{3,96}$/.test(assetId) && !uniqueClips.has(assetId)) {
      uniqueClips.set(assetId, clip);
    }
  }

  const assets = [];
  for (const [assetId, clip] of uniqueClips) {
    const frameRate = Number(clip.fps);
    const frameRateMode = clip.proxyFrameRateMode;
    const expectedSha256 = clip.proxySha256;
    if (
      frameRateMode !== "cfr" ||
      !Number.isFinite(frameRate) ||
      frameRate <= 0 ||
      frameRate > 60 ||
      typeof expectedSha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(expectedSha256)
    ) {
      throw new Error(`unverified CFR proxy contract for ${assetId}`);
    }

    const proxyPath = path.join(
      runtimeRoot,
      "cache",
      "assets",
      assetId,
      "proxy.mp4",
    );
    const actualSha256 = await sha256File(proxyPath);
    if (actualSha256 !== expectedSha256) {
      throw new Error(`proxy hash mismatch for ${assetId}`);
    }
    assets.push({
      actualSha256,
      assetId,
      frameRate,
      frameRateMode,
      proxyPath,
      storedSha256: expectedSha256,
    });
  }

  return {
    assets,
    passed: assets.length >= 5,
    verifiedAssetCount: assets.length,
  };
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function remoteUrl(pathname) {
  const url = new URL(`http://127.0.0.1:${remotePort}${pathname}`);
  url.searchParams.set("token", token);
  return url;
}

function remoteSocketUrl() {
  const url = new URL(`ws://127.0.0.1:${remotePort}/api/remote/socket`);
  url.searchParams.set("token", token);
  return url;
}

async function sampleMemory() {
  await sampleResources();
}

async function sampleResources() {
  const snapshot = await processTreeSnapshot(appProcess.pid);
  if (!snapshot) return;
  memorySamples.push(round(snapshot.rssKb / 1024));
  cpuSamples.push(round(snapshot.cpuPercent));
}

async function shutdownApp() {
  killProcessTree(appProcess.pid, "SIGTERM");
  const graceful = await Promise.race([
    appClosePromise,
    delay(3000).then(() => null),
  ]);
  if (graceful) return graceful;
  killProcessTree(appProcess.pid, "SIGKILL");
  return await Promise.race([appClosePromise, delay(3000).then(() => null)]);
}

async function writeReport(payload) {
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, `${JSON.stringify(payload, null, 2)}\n`, {
    mode: 0o600,
  });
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

function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function round(value) {
  return Number.isFinite(Number(value))
    ? Math.round(Number(value) * 1000) / 1000
    : 0;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
