#!/usr/bin/env node
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { captureMacOutputPlayback } from "./macos-output-window-proof.mjs";
import {
  evaluateNativeOutputCadence,
  selectNativeCadenceEvents,
  steadyMinimumSamples,
  summarizeNativeOutputCadence,
} from "./native-output-live-policy.mjs";
import { killProcessTree } from "./process-guard.mjs";
import { root } from "./run-command.mjs";
import {
  assertLiveSmokeCapacity,
  monitorRuntimeCpu,
} from "./live-smoke-capacity.mjs";
import {
  steadyStateCfrSkipRateLimit,
  transitionCfrSkipRateLimit,
} from "./production-cadence-policy.mjs";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`Usage: node scripts/native-output-live-smoke.mjs

Runs the strict AVFoundation helper gate against two ready runtime assets. The
gate measures steady deck A, both concurrently playing decks during a real
8-second transition, and clean settled deck B. Every phase requires measured
CFR PTS acquisition gaps at display-link, source-cadence agreement,
playback-deficit compliance and zero stalls. It also proves the 1-2-1 decoder
lifecycle and moving output.

Environment:
  VJ_ENGINE_DATA_DIR=<runtime>  Runtime containing two ready assets with FPS.

Report: outputs/smokes/native-output-live.report.json
Images: outputs/smokes/native-output-live.png and
        outputs/smokes/native-output-live-crossfade.png`);
  process.exit(0);
}

const reportPath = path.join(
  root,
  "outputs/smokes/native-output-live.report.json",
);
const screenshotPath = "outputs/smokes/native-output-live.png";
const crossfadeScreenshotPath =
  "outputs/smokes/native-output-live-crossfade.png";
await Promise.all(
  [reportPath, screenshotPath, crossfadeScreenshotPath].map((artifactPath) =>
    fs.rm(path.resolve(root, artifactPath), { force: true }),
  ),
);
const hostCapacity = assertLiveSmokeCapacity();
const cpuMonitor = monitorRuntimeCpu();

const helperPath = path.join(root, "build/native/vj-native-output-helper");
const runtimeRoot = path.resolve(
  process.env.VJ_ENGINE_DATA_DIR ??
    path.join(os.homedir(), "Library/Application Support/vj-engine/runtime"),
);
const database = new DatabaseSync(path.join(runtimeRoot, "library.sqlite3"), {
  readOnly: true,
});
const assets = database
  .prepare(
    `
      SELECT id, title, proxy_path, duration_seconds, fps, metadata_json
      FROM assets
      WHERE status = 'ready'
        AND proxy_path IS NOT NULL
      ORDER BY CASE WHEN title = 'Laser Tunnel' THEN 0 ELSE 1 END,
        quality_score DESC,
        id
      LIMIT 2
    `,
  )
  .all();
database.close();

if (assets.length < 2) {
  throw new Error("native output smoke requires two ready library assets");
}
const proxyContracts = await Promise.all(
  assets.map((asset) => requireVerifiedProxyContract(asset)),
);
const sourceFrameRates = proxyContracts.map((contract) => contract.frameRate);

const events = [];
const stderr = [];
let stdoutBuffer = "";
const helper = spawn(helperPath, ["--fullscreen"], {
  cwd: root,
  detached: true,
  env: {
    ...process.env,
    VJ_ENGINE_NATIVE_FRAME_PROBE: "1",
    VJ_ENGINE_NATIVE_VISIBLE_PROOF: "1",
  },
  stdio: ["pipe", "pipe", "pipe"],
});

helper.stdout.on("data", (chunk) => {
  stdoutBuffer += chunk.toString();
  const lines = stdoutBuffer.split("\n");
  stdoutBuffer = lines.pop() ?? "";
  for (const line of lines) {
    try {
      events.push(JSON.parse(line));
    } catch {
      // The helper protocol ignores non-JSON diagnostics.
    }
  }
});
helper.stderr.on("data", (chunk) => stderr.push(chunk.toString()));

try {
  await waitFor(() => events.some((event) => event.event === "ready"), 10_000);
  helper.stdin.write(
    `${JSON.stringify({ type: "prepare", path: String(assets[1].proxy_path) })}\n`,
  );
  const metadataWarmup = await waitForEvent(
    (event) =>
      event.event === "prepared" && event.path === String(assets[1].proxy_path),
    10_000,
  );
  const deckAStart = events.length;
  sendState(0);
  const steadyA = await waitForEvent(
    (event) =>
      event.event === "decoder-state" &&
      event.phase === "steady" &&
      event.count === 1,
    5_000,
  );
  const deckA = await waitForCadenceWindow(
    "A",
    sourceFrameRates[0],
    30_000,
    deckAStart,
    "steady",
  );
  const firstRaise = await raiseOutputWindow();
  const firstProof = await captureMacOutputPlayback({
    root,
    screenshotPath,
    timeoutMs: 10_000,
    windowName: "VJ Engine Native Output",
    windowNumber: firstRaise.windowNumber,
    ownerPid: helper.pid,
  });

  const transitionStart = events.length;
  sendState(1, 8_000);
  const transitionDecoders = await waitForEvent(
    (event) =>
      event.event === "decoder-state" &&
      event.phase === "transition" &&
      event.count === 2,
    5_000,
    transitionStart,
  );
  // Production state snapshots keep arriving mid-fade; an unchanged snapshot
  // must not settle or restart the running transition.
  sendState(1, 8_000);
  const secondRaise = await raiseOutputWindow(firstRaise.windowNumber);
  const secondProof = await captureMacOutputPlayback({
    root,
    screenshotPath: crossfadeScreenshotPath,
    timeoutMs: 5_000,
    windowName: "VJ Engine Native Output",
    windowNumber: firstProof.windowNumber,
    ownerPid: helper.pid,
  });
  const settledB = await waitForEvent(
    (event) =>
      event.event === "decoder-state" &&
      event.phase === "settled" &&
      event.count === 1,
    12_000,
    transitionStart,
  );
  const transitionEnd = events.indexOf(settledB);
  const transitionA = summarizeTransitionCadence(
    "A",
    sourceFrameRates[0],
    transitionStart,
    transitionEnd,
  );
  const transitionB = summarizeTransitionCadence(
    "B",
    sourceFrameRates[1],
    transitionStart,
    transitionEnd,
  );
  if (!transitionA || !transitionB) {
    throw new Error(
      "native output transition did not publish both cadence streams",
    );
  }
  const settledBoundary = await waitForEvent(
    (event) =>
      event.event === "cadence" &&
      event.layer === "B" &&
      event.playing === true &&
      Number(event.elapsedSeconds) >= 2.8,
    7_000,
    transitionEnd + 1,
  );
  const deckBStart = events.indexOf(settledBoundary) + 1;
  const deckB = await waitForCadenceWindow(
    "B",
    sourceFrameRates[1],
    30_000,
    deckBStart,
    "settled",
  );
  const cadenceGates = {
    steadyA: evaluateNativeOutputCadence(deckA, {
      cfrSkipRateLimit: steadyStateCfrSkipRateLimit,
      expectedSourceFrameRate: sourceFrameRates[0],
      minimumSamples: steadyMinimumSamples,
    }),
    steadyB: evaluateNativeOutputCadence(deckB, {
      cfrSkipRateLimit: steadyStateCfrSkipRateLimit,
      expectedSourceFrameRate: sourceFrameRates[1],
      minimumSamples: steadyMinimumSamples,
    }),
    transitionA: evaluateNativeOutputCadence(transitionA, {
      cfrSkipRateLimit: transitionCfrSkipRateLimit,
      expectedSourceFrameRate: sourceFrameRates[0],
      minimumSamples: 1,
    }),
    transitionB: evaluateNativeOutputCadence(transitionB, {
      cfrSkipRateLimit: transitionCfrSkipRateLimit,
      expectedSourceFrameRate: sourceFrameRates[1],
      minimumSamples: 1,
    }),
  };

  const hostRuntimeCapacity = await cpuMonitor.finish();
  const report = {
    ok:
      hostRuntimeCapacity.ok &&
      Boolean(metadataWarmup) &&
      Boolean(steadyA) &&
      Boolean(transitionDecoders) &&
      Boolean(settledB) &&
      visibleProofPassed(firstProof, firstRaise) &&
      visibleProofPassed(secondProof, secondRaise) &&
      firstRaise.windowNumber === secondRaise.windowNumber &&
      JSON.stringify(firstProof.bounds) ===
        JSON.stringify(secondProof.bounds) &&
      Object.values(cadenceGates).every((gate) => gate.passed),
    assets: assets.map((asset, index) => ({
      id: asset.id,
      proxyContract: proxyContracts[index],
      sourceFrameRate: sourceFrameRates[index],
      title: asset.title,
    })),
    cadence: {
      A: deckA,
      B: deckB,
      transition: {
        A: transitionA,
        B: transitionB,
        eventEndIndex: transitionEnd,
        eventStartIndex: transitionStart,
        sampleCount: transitionA.samples.length + transitionB.samples.length,
        transitionMs: 8_000,
      },
    },
    cadenceGates,
    decoders: {
      normal: Number(steadyA?.count),
      transition: Number(transitionDecoders?.count),
      settled: Number(settledB?.count),
    },
    metadataWarmup: {
      assetId: assets[1].id,
      ready: Boolean(metadataWarmup),
    },
    events,
    hostCapacity,
    hostRuntimeCapacity,
    output: {
      crossfade: secondProof,
      first: firstProof,
      raiseAcks: [firstRaise, secondRaise],
    },
    stderr: stderr.join("").slice(-4_000),
  };
  await writeReport(report);
  console.log(JSON.stringify(report, null, 2));

  if (!report.ok) {
    process.exitCode = 1;
  }
} catch (error) {
  const report = {
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    events,
    hostCapacity,
    hostRuntimeCapacity: await cpuMonitor.finish(),
    stderr: stderr.join("").slice(-4_000),
  };
  await writeReport(report);
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await cpuMonitor.finish();
  helper.stdin.write(`${JSON.stringify({ type: "close" })}\n`);
  await delay(300);
  killProcessTree(helper.pid, "SIGKILL");
}

function sendState(crossfade, transitionMs = 800) {
  const layer = (asset, proxyContract) => ({
    endSeconds: Math.max(3, Math.min(Number(asset.duration_seconds), 12)),
    path: String(asset.proxy_path),
    proxySha256: proxyContract.sha256,
    sourceFrameRate: proxyContract.frameRate,
    sourceFrameRateMode: proxyContract.frameRateMode,
    startSeconds: 0,
  });
  helper.stdin.write(
    `${JSON.stringify({
      blackout: false,
      crossfade,
      layers: {
        A: layer(assets[0], proxyContracts[0]),
        B: layer(assets[1], proxyContracts[1]),
      },
      playing: true,
      transitionMs,
      type: "state",
    })}\n`,
  );
}

async function raiseOutputWindow(expectedWindowNumber = null) {
  const requestId = crypto.randomUUID();
  const startIndex = events.length;
  helper.stdin.write(`${JSON.stringify({ requestId, type: "raise" })}\n`);
  const raised = await waitForEvent(
    (event) => event.event === "raised" && event.requestId === requestId,
    3_000,
    startIndex,
  );
  if (
    Number(raised.ownerPid) !== Number(helper.pid) ||
    raised.windowName !== "VJ Engine Native Output" ||
    !Number.isInteger(Number(raised.windowNumber)) ||
    Number(raised.windowNumber) <= 0
  ) {
    throw new Error("native output helper returned an invalid raise proof");
  }
  if (
    expectedWindowNumber !== null &&
    Number(raised.windowNumber) !== Number(expectedWindowNumber)
  ) {
    throw new Error(
      "native output helper window changed between visible proofs",
    );
  }
  return {
    ownerPid: Number(raised.ownerPid),
    requestId,
    windowName: raised.windowName,
    windowNumber: Number(raised.windowNumber),
  };
}

function visibleProofPassed(proof, raiseAck) {
  return (
    proof?.captureMode === "screen-region" &&
    proof?.changed === true &&
    Number(proof?.ownerPid) === Number(raiseAck?.ownerPid) &&
    Number(proof?.windowNumber) === Number(raiseAck?.windowNumber) &&
    Array.isArray(proof?.zOrderSnapshots) &&
    proof.zOrderSnapshots.length === 4 &&
    proof.zOrderSnapshots.every(
      (snapshot) =>
        Array.isArray(snapshot?.blockers) &&
        snapshot.blockers.length === 0 &&
        Number(snapshot?.target?.ownerPid) === Number(raiseAck?.ownerPid) &&
        Number(snapshot?.target?.number) === Number(raiseAck?.windowNumber) &&
        Number(snapshot?.target?.zIndex) >= 0,
    )
  );
}

async function waitForCadenceWindow(
  layer,
  targetFps,
  timeoutMs,
  startIndex,
  decoderPhase,
) {
  let matched = null;
  await waitFor(() => {
    matched = summarizeNativeOutputCadence(
      selectNativeCadenceEvents(events, { decoderPhase, layer, startIndex }),
      {
        expectedSourceFrameRate: targetFps,
        minimumSamples: steadyMinimumSamples,
      },
    );
    return Boolean(matched);
  }, timeoutMs);
  return matched;
}

function summarizeTransitionCadence(layer, targetFps, startIndex, endIndex) {
  return summarizeNativeOutputCadence(
    selectNativeCadenceEvents(events, {
      decoderPhase: "transition",
      endIndex,
      layer,
      startIndex,
    }),
    { expectedSourceFrameRate: targetFps, minimumElapsedSeconds: 2.8 },
  );
}

async function waitForEvent(predicate, timeoutMs, startIndex = 0) {
  let matched = null;
  await waitFor(() => {
    matched = [...events.slice(startIndex)].reverse().find(predicate) ?? null;
    return Boolean(matched);
  }, timeoutMs);
  return matched;
}

async function requireVerifiedProxyContract(asset) {
  let metadata;
  try {
    metadata = JSON.parse(String(asset.metadata_json ?? "{}"));
  } catch {
    throw new Error(`invalid proxy metadata for ${String(asset.id)}`);
  }
  const frameRate = Number(metadata.proxy_frame_rate);
  const frameRateMode = metadata.proxy_frame_rate_mode;
  const sha256 = metadata.proxy_sha256;
  if (
    frameRateMode !== "cfr" ||
    !Number.isFinite(frameRate) ||
    frameRate <= 0 ||
    frameRate > 60 ||
    typeof sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(sha256)
  ) {
    throw new Error(
      `native output smoke requires a verified CFR proxy contract for ${String(asset.id)}`,
    );
  }
  const actualSha256 = await sha256File(String(asset.proxy_path));
  if (actualSha256 !== sha256) {
    throw new Error(
      `native output proxy hash mismatch for ${String(asset.id)}`,
    );
  }
  return { actualSha256, frameRate, frameRateMode, sha256 };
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

async function waitFor(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(100);
  }
  throw new Error("native output smoke timed out");
}

async function writeReport(report) {
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, {
    mode: 0o600,
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
