#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  clickRemoteButton,
  createIphoneSafariSession,
  deleteWebdriverSession,
  executeWebdriverScript,
  navigateWebdriverSession,
  redactWebdriverMessage,
  remoteSurfaceSnapshot,
  setRemoteFileInput,
  waitForRemoteSurface,
  webdriverScreenshot,
} from "./iphone-webdriver-client.mjs";
import {
  parsePhysicalIphoneDeviceStatus,
  readIphoneLockState,
} from "./iphone-device-status.mjs";
import { writeDelayedAiMockFfmpeg } from "./iphone-smoke-ffmpeg.mjs";
import { parseIphoneRemoteSmokeArgs } from "./iphone-remote-smoke-support.mjs";
import { waitForPlaylistCount } from "./iphone-smoke-waits.mjs";
import {
  createTailBuffer,
  delay,
  fetchWithTimeout,
  randomSuffix,
  remoteUrl,
  reserveLoopbackPort,
  shutdownChild,
  writePrivateFile,
  writePrivateJsonFile,
} from "./network-smoke-helpers.mjs";
import { processTreeSnapshot } from "./process-guard.mjs";
import { electronLaunchArgs, root } from "./run-command.mjs";
import {
  generateRuntimeFixtureVideo,
  seedRuntimeVideoLibrary,
} from "./runtime-video-fixtures.mjs";

const REFERENCE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const args = parseIphoneRemoteSmokeArgs(process.argv.slice(2), root);
const runtimeRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-iphone-remote-"),
);
const remotePort = await reserveLoopbackPort();
const webdriverPort = await reserveDistinctPort(remotePort);
const token = `iphone-remote-${randomSuffix()}`;
const lanHost = localLanHost();
const webdriverBaseUrl = `http://127.0.0.1:${webdriverPort}`;
const delayedFfmpegPath = path.join(runtimeRoot, "delayed-ffmpeg.mjs");
const physicalUploadPath = path.join(
  runtimeRoot,
  "fixtures",
  "iphone-upload.mp4",
);
const appTail = createTailBuffer();
const driverTail = createTailBuffer();
const actions = [];
const startedAt = Date.now();
let app = null;
let appClosePromise = null;
let driver = null;
let driverClosePromise = null;
let report = null;
let sessionId = "";
let physicalDevice = null;
let runtimeInitialized = false;
let stage = "preflight";

await fs.mkdir(path.dirname(args.reportJson), { recursive: true });
await fs.mkdir(path.dirname(args.screenshot), { recursive: true });

try {
  physicalDevice = await physicalDeviceStatus(args.deviceName);

  if (!physicalDevice.available) {
    throw new Error(`physical iPhone ${args.deviceName} is not available`);
  }

  const lockState = await readIphoneLockState(args.deviceName, { runCommand });
  physicalDevice = { ...physicalDevice, lockState };

  if (lockState.passcodeRequired) {
    throw new Error("physical iPhone device is locked", {
      cause: { error: "iphone-locked" },
    });
  }

  await seedRuntimeVideoLibrary({
    assetIdPrefix: "asset_iphone_remote",
    clipCount: 8,
    clipDurationSeconds: 8,
    metadata: { iphone_remote_smoke: true, scene_cut_count: 3 },
    runtimeRoot,
    sourceHashPrefix: "iphone-remote",
    titlePrefix: "iPhone Remote Dance Clip",
  });
  await generateRuntimeFixtureVideo({
    durationSeconds: 6,
    index: 19,
    outputPath: physicalUploadPath,
  });
  await writeDelayedAiMockFfmpeg(delayedFfmpegPath);
  runtimeInitialized = true;

  ({ child: app, closePromise: appClosePromise } = spawnTracked(
    "pnpm",
    electronLaunchArgs(),
    {
      cwd: root,
      env: {
        ...process.env,
        VJ_ENGINE_DATA_DIR: runtimeRoot,
        VJ_ENGINE_FFMPEG: delayedFfmpegPath,
        VJ_ENGINE_REMOTE_BIND_HOST: "0.0.0.0",
        VJ_ENGINE_REMOTE_DEBUGGING_PORT: "",
        VJ_ENGINE_REMOTE_PORT: String(remotePort),
        VJ_ENGINE_REMOTE_TOKEN: token,
        VJ_ENGINE_TRACK_PREGEN_AI_CONFIRMED: "0",
        VJ_ENGINE_TRACK_PREGEN_DISCOVERY: "0",
        VJ_ENGINE_TRACK_PREGEN_INCLUDE_AI: "0",
      },
      tail: appTail,
    },
  ));

  await waitForAppReady(remotePort, token, args.appReadyTimeoutMs);
  await sendRemoteCommand(remotePort, token, { command: "refresh-library" });
  const initialStatus = await waitForPlaylist(remotePort, token, 4);
  const remotePageUrl =
    `http://${lanHost}:${remotePort}/?token=${encodeURIComponent(token)}` +
    "&locale=de#/remote";

  ({ child: driver, closePromise: driverClosePromise } = spawnTracked(
    "xcrun",
    ["safaridriver", "-p", String(webdriverPort)],
    { cwd: root, env: process.env, tail: driverTail },
  ));
  await waitForWebdriverReady(webdriverBaseUrl);
  await delay(args.pairingGraceMs);

  const session = await createIphoneSafariSession(
    webdriverBaseUrl,
    args.deviceName,
    { timeoutMs: args.sessionTimeoutMs },
  );

  if (!session.ok || !session.value?.sessionId) {
    throw new Error(session.value?.message || "iPhone Safari session failed", {
      cause: {
        error: session.value?.error ?? "session not created",
        httpStatus: session.httpStatus,
      },
    });
  }

  sessionId = session.value.sessionId;
  const navigation = await navigateWebdriverSession(
    webdriverBaseUrl,
    sessionId,
    remotePageUrl,
    { timeoutMs: args.sessionTimeoutMs },
  );

  if (!navigation.ok) {
    throw new Error(navigation.value?.message || "iPhone navigation failed");
  }

  stage = "live";
  const initialSurface = await waitForRemoteSurface(
    webdriverBaseUrl,
    sessionId,
    (surface) =>
      surface?.hasLive === true &&
      ["Live", "Medien", "Planen", "System"].every((label) =>
        surface.topTabs.includes(label),
      ),
    { timeoutMs: args.uiTimeoutMs },
  );
  actions.push(surfaceProof("live", initialSurface));

  stage = "media";
  const mediaSurface = await activateTopTab("Medien", "hasQueue");
  actions.push(surfaceProof("media", mediaSurface));
  await clickRequired("button", "Bibliothek");
  const librarySurface = await waitForRemoteSurface(
    webdriverBaseUrl,
    sessionId,
    (surface) => surface?.buttonLabels.includes("Playlist"),
    { timeoutMs: args.uiTimeoutMs },
  );
  actions.push(surfaceProof("library", librarySurface));
  await clickRequired("button", "Playlist");

  stage = "autopilot";
  const createSurface = await activateTopTab("Planen", "hasAutopilot");
  requireSurfaceCapabilities(createSurface, ["hasAutopilotReferenceUpload"]);
  actions.push(surfaceProof("autopilot", createSurface));
  await clickRequired("button", "Details");
  const operationsSurface = await waitForRemoteSurface(
    webdriverBaseUrl,
    sessionId,
    (surface) => surface?.hasOperationsStatus === true,
    { timeoutMs: args.uiTimeoutMs },
  );
  actions.push(surfaceProof("operations", operationsSurface));
  await clickRequired(".remote-operations-card button", "Schließen");
  stage = "upload";
  const uploadSurface = await activateCreateTab("Upload", "hasUpload");
  requireSurfaceCapabilities(uploadSurface, ["hasUploadInput"]);
  actions.push(surfaceProof("upload", uploadSurface));
  const videoBytes = await fs.readFile(physicalUploadPath);
  const uploadDispatch = await setRemoteFileInput(
    webdriverBaseUrl,
    sessionId,
    ".remote-upload-card input[type=file]",
    {
      base64: videoBytes.toString("base64"),
      mimeType: "video/mp4",
      name: "iphone-party-upload.mp4",
    },
    { timeoutMs: args.uiTimeoutMs },
  );
  requireFileDispatch(uploadDispatch, videoBytes.length, "video upload");
  const uploadStatus = await waitForPlaylist(
    remotePort,
    token,
    initialStatus.playerState.playlist.length + 1,
    args.uploadTimeoutMs,
  );
  actions.push({
    action: "upload-video",
    ok: true,
    playlistCount: uploadStatus.playerState.playlist.length,
    sizeBytes: videoBytes.length,
  });

  stage = "ai";
  const aiSurface = await activateCreateTab("KI", "hasAi");
  requireSurfaceCapabilities(aiSurface, ["hasReferenceUpload"]);
  actions.push(surfaceProof("ai", aiSurface));
  const referenceBytes = Buffer.from(REFERENCE_PNG_BASE64, "base64");
  const referenceDispatch = await setRemoteFileInput(
    webdriverBaseUrl,
    sessionId,
    ".remote-ai-reference-images input[type=file]",
    {
      base64: REFERENCE_PNG_BASE64,
      mimeType: "image/png",
      name: "iphone-consent-reference.png",
    },
    { timeoutMs: args.uiTimeoutMs },
  );
  requireFileDispatch(
    referenceDispatch,
    referenceBytes.length,
    "reference image upload",
  );
  const referenceSurface = await waitForRemoteSurface(
    webdriverBaseUrl,
    sessionId,
    (surface) => Number(surface?.referenceImageCount) >= 1,
    { timeoutMs: args.uiTimeoutMs },
  );
  if (Number(referenceSurface.selectedReferenceImageCount) < 1) {
    await clickRequired(
      ".remote-reference-strip button",
      "iphone-consent-reference.png",
    );
  }
  const selectedReferenceSurface = await waitForRemoteSurface(
    webdriverBaseUrl,
    sessionId,
    (surface) => Number(surface?.selectedReferenceImageCount) >= 1,
    { timeoutMs: args.uiTimeoutMs },
  );
  actions.push({
    ...surfaceProof("reference-image", selectedReferenceSurface),
    selectedReferenceImageCount:
      selectedReferenceSurface.selectedReferenceImageCount,
  });

  stage = "ai-cancel";
  const previousAiJobIds = new Set(
    (await listRemoteAiJobs(remotePort, token)).map((job) => job.id),
  );
  await clickRequired(".remote-ai-card button", "Testclip ohne Kosten");
  const runningAiJob = await waitForNewRemoteAiJob(
    remotePort,
    token,
    previousAiJobIds,
    args.uiTimeoutMs,
  );
  await waitForRemoteSurface(
    webdriverBaseUrl,
    sessionId,
    (surface) => surface?.hasAiCancelAction === true,
    { timeoutMs: args.uiTimeoutMs },
  );
  await clickRequired(".remote-ai-card button", "Abbrechen");
  const cancelledAiJob = await waitForRemoteAiJobStatus(
    remotePort,
    token,
    runningAiJob.id,
    "cancelled",
    args.uiTimeoutMs,
  );
  actions.push({
    action: "ai-cancel",
    ok:
      cancelledAiJob.status === "cancelled" &&
      Array.isArray(cancelledAiJob.referenceImageIds) &&
      cancelledAiJob.referenceImageIds.length === 1,
    referenceImagesAttached:
      Array.isArray(cancelledAiJob.referenceImageIds) &&
      cancelledAiJob.referenceImageIds.length === 1,
    status: cancelledAiJob.status,
  });
  stage = "system";
  const systemSurface = await activateTopTab("System", "hasSystem");
  requireSurfaceCapabilities(systemSurface, ["hasOperationsStatus"]);
  actions.push(surfaceProof("system", systemSurface));

  stage = "live-next";
  await activateTopTab("Live", "hasLive");
  const selectedBefore = (await appStatus(remotePort, token)).playerState
    .selectedClipId;
  await clickRequired("button", "Weiter");
  const selectedAfter = await waitForSelectedClipChange(
    remotePort,
    token,
    selectedBefore,
  );
  actions.push({
    action: "next",
    ok: Boolean(selectedAfter && selectedAfter !== selectedBefore),
    selectedChanged: selectedAfter !== selectedBefore,
  });

  stage = "screenshot";
  await delay(3_000);
  await executeWebdriverScript(
    webdriverBaseUrl,
    sessionId,
    "window.scrollTo({ behavior: 'auto', left: 0, top: 0 }); return window.scrollY;",
    [],
    { timeoutMs: args.uiTimeoutMs },
  );
  await delay(250);
  const screenshot = await webdriverScreenshot(webdriverBaseUrl, sessionId, {
    timeoutMs: args.uiTimeoutMs,
  });

  if (!screenshot.ok || typeof screenshot.value !== "string") {
    throw new Error(screenshot.value?.message || "iPhone screenshot failed");
  }

  await writePrivateFile(
    args.screenshot,
    Buffer.from(screenshot.value, "base64"),
  );
  const finalSurface = await remoteSurfaceSnapshot(
    webdriverBaseUrl,
    sessionId,
    {
      timeoutMs: args.uiTimeoutMs,
    },
  );

  report = {
    ok: actions.every((action) => action.ok),
    actions,
    device: physicalDevice,
    durationMs: Date.now() - startedAt,
    finalSurface,
    initialPlaylistCount: initialStatus.playerState.playlist.length,
    remote: {
      host: lanHost,
      physicalLanConnected: true,
      port: remotePort,
      tokenRequired: true,
      url: `http://${lanHost}:${remotePort}/?token=[redacted]&locale=de#/remote`,
    },
    screenshot: path.basename(args.screenshot),
    webdriver: {
      browserName: session.value.capabilities?.browserName ?? "Safari",
      sessionCreated: true,
    },
  };
} catch (error) {
  const cause = recordFromUnknown(error?.cause);
  const message = redactSecrets(
    error instanceof Error ? error.message : String(error),
  );

  report = {
    ok: false,
    actions,
    blocker: classifyBlocker(message),
    device: physicalDevice,
    durationMs: Date.now() - startedAt,
    error: {
      code: cause?.error ?? "iphone-remote-smoke-failed",
      httpStatus: cause?.httpStatus ?? null,
      message,
      stage,
    },
    failureContext:
      cause && !("error" in cause) && !("httpStatus" in cause)
        ? cause
        : undefined,
    runtimePreserved: true,
    runtimeRoot,
    webdriver: {
      sessionCreated: Boolean(sessionId),
    },
  };
  process.exitCode = 1;
} finally {
  if (sessionId) {
    await deleteWebdriverSession(webdriverBaseUrl, sessionId, {
      timeoutMs: 5000,
    }).catch(() => undefined);
  }

  const appProcessesBeforeCleanup = app
    ? ((await processTreeSnapshot(app.pid))?.processes.length ?? 0)
    : 0;
  const driverClose = driver
    ? await shutdownChild(driver, driverClosePromise)
    : null;
  const appClose = app ? await shutdownChild(app, appClosePromise) : null;
  const appProcessesAfterCleanup = app
    ? ((await processTreeSnapshot(app.pid))?.processes.length ?? 0)
    : 0;
  const driverProcessesAfterCleanup = driver
    ? ((await processTreeSnapshot(driver.pid))?.processes.length ?? 0)
    : 0;

  report = {
    ...report,
    cleanup: {
      appClose,
      appProcessesAfterCleanup,
      appProcessesBeforeCleanup,
      driverClose,
      driverProcessesAfterCleanup,
    },
    diagnostics: report?.ok
      ? undefined
      : {
          appTail: redactSecrets(appTail.value()),
          driverTail: redactSecrets(driverTail.value()),
        },
  };

  if (report.ok || !runtimeInitialized) {
    await fs.rm(runtimeRoot, { force: true, recursive: true });
    report.runtimePreserved = false;
    report.runtimeRoot = null;
  }

  await writePrivateJsonFile(args.reportJson, report);
  console.log(JSON.stringify(report, null, 2));
}

async function activateTopTab(label, expectedSurfaceKey) {
  await clickRequired(".remote-tab", label);
  return await waitForRemoteSurface(
    webdriverBaseUrl,
    sessionId,
    (surface) =>
      surface?.activeTopTab === label && surface?.[expectedSurfaceKey] === true,
    { timeoutMs: args.uiTimeoutMs },
  );
}

async function activateCreateTab(label, expectedSurfaceKey) {
  await clickRequired(".remote-create-tab", label);
  return await waitForRemoteSurface(
    webdriverBaseUrl,
    sessionId,
    (surface) =>
      surface?.activeCreateTab === label &&
      surface?.[expectedSurfaceKey] === true,
    { timeoutMs: args.uiTimeoutMs },
  );
}

async function clickRequired(selector, label) {
  const clicked = await clickRemoteButton(
    webdriverBaseUrl,
    sessionId,
    selector,
    label,
    { timeoutMs: args.uiTimeoutMs },
  );

  if (!clicked?.clicked) {
    throw new Error(
      `expected one physical iPhone button ${label}, found ${clicked?.matchCount ?? 0}`,
    );
  }
}

function surfaceProof(action, surface) {
  return {
    action,
    activeCreateTab: surface.activeCreateTab,
    activeTopTab: surface.activeTopTab,
    ok: true,
  };
}

function requireSurfaceCapabilities(surface, keys) {
  const missing = keys.filter((key) => surface?.[key] !== true);

  if (missing.length) {
    throw new Error(
      `physical iPhone remote surface is missing ${missing.join(", ")}`,
    );
  }
}

function requireFileDispatch(result, expectedBytes, label) {
  if (!result?.dispatched || Number(result.sizeBytes) !== expectedBytes) {
    throw new Error(`physical iPhone ${label} was not dispatched`);
  }
}

async function listRemoteAiJobs(port, accessToken) {
  const response = await fetchWithTimeout(
    remoteUrl(port, accessToken, "/api/ai-video/jobs"),
  );
  const payload = await response.json();

  if (!response.ok || payload.ok === false || !Array.isArray(payload.jobs)) {
    throw new Error(payload.error ?? "VJ Engine AI job list failed");
  }

  return payload.jobs;
}

async function waitForNewRemoteAiJob(
  port,
  accessToken,
  previousIds,
  timeoutMs,
) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const job = (await listRemoteAiJobs(port, accessToken)).find(
      (candidate) => !previousIds.has(candidate.id),
    );

    if (job?.status === "queued" || job?.status === "running") {
      return job;
    }

    if (job) {
      throw new Error(
        `physical iPhone AI job left cancellable state: ${job.status}`,
      );
    }

    await delay(150);
  }

  throw new Error("physical iPhone AI job did not start");
}

async function waitForRemoteAiJobStatus(
  port,
  accessToken,
  jobId,
  expectedStatus,
  timeoutMs,
) {
  const startedAt = Date.now();
  let current = null;

  while (Date.now() - startedAt < timeoutMs) {
    current = (await listRemoteAiJobs(port, accessToken)).find(
      (job) => job.id === jobId,
    );

    if (current?.status === expectedStatus) {
      return current;
    }

    if (current && ["completed", "error"].includes(current.status)) {
      break;
    }

    await delay(150);
  }

  throw new Error(
    `physical iPhone AI job did not reach ${expectedStatus}: ${current?.status ?? "missing"}`,
  );
}

async function physicalDeviceStatus(deviceName) {
  const result = await runCommand("xcrun", ["devicectl", "list", "devices"]);
  return parsePhysicalIphoneDeviceStatus(deviceName, result.stdout);
}

function spawnTracked(command, commandArgs, options) {
  const child = spawn(command, commandArgs, {
    cwd: options.cwd,
    detached: true,
    env: options.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closePromise = new Promise((resolve) => {
    child.on("close", (code, signal) => resolve({ code, signal }));
  });

  child.stdout.on("data", (chunk) => options.tail.push(chunk));
  child.stderr.on("data", (chunk) => options.tail.push(chunk));
  return { child, closePromise };
}

async function waitForAppReady(port, accessToken, timeoutMs) {
  const startedAt = Date.now();
  let lastFailure = "no response";

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetchWithTimeout(
        remoteUrl(port, accessToken, "/api/remote/status"),
        {},
        2000,
      );

      if (response.ok) {
        return;
      }
      lastFailure = `HTTP ${response.status}`;
    } catch (error) {
      lastFailure = error instanceof Error ? error.message : String(error);
      // App startup is still in progress.
    }

    await delay(250);
  }

  throw new Error(
    `VJ Engine remote did not start within ${timeoutMs}ms (${lastFailure})`,
  );
}

async function waitForWebdriverReady(baseUrl) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < 10_000) {
    try {
      const response = await fetchWithTimeout(`${baseUrl}/status`, {}, 1000);
      const payload = await response.json();

      if (response.ok && payload?.value?.ready) {
        return;
      }
    } catch {
      // SafariDriver startup is still in progress.
    }

    await delay(200);
  }

  throw new Error("SafariDriver did not become ready");
}

async function waitForPlaylist(port, accessToken, minimum, timeoutMs = 20_000) {
  return await waitForPlaylistCount({
    minimum,
    readStatus: () => appStatus(port, accessToken),
    timeoutMs,
  });
}

async function waitForSelectedClipChange(port, accessToken, previous) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < 5000) {
    const selected = (await appStatus(port, accessToken)).playerState
      ?.selectedClipId;

    if (selected && selected !== previous) {
      return selected;
    }

    await delay(150);
  }

  return null;
}

async function appStatus(port, accessToken) {
  const response = await fetchWithTimeout(
    remoteUrl(port, accessToken, "/api/remote/status"),
  );
  const payload = await response.json();

  if (!response.ok || payload.ok === false) {
    throw new Error(payload.error ?? "VJ Engine status request failed");
  }

  return payload;
}

async function sendRemoteCommand(port, accessToken, body) {
  const response = await fetchWithTimeout(
    remoteUrl(port, accessToken, "/api/remote/command"),
    {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "POST",
    },
  );
  const payload = await response.json();

  if (!response.ok || payload.ok === false) {
    throw new Error(payload.error ?? "VJ Engine command failed");
  }

  return payload;
}

function localLanHost() {
  const addresses = Object.values(os.networkInterfaces())
    .flatMap((items) => items ?? [])
    .filter((address) => address.family === "IPv4" && !address.internal)
    .map((address) => address.address);
  const preferred = addresses.find((address) =>
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address),
  );

  if (!preferred) {
    throw new Error(
      "no private LAN IPv4 address available for physical iPhone",
    );
  }

  return preferred;
}

async function reserveDistinctPort(otherPort) {
  let port = await reserveLoopbackPort();

  while (port === otherPort) {
    port = await reserveLoopbackPort();
  }

  return port;
}

function classifyBlocker(message) {
  const normalized = message.toLowerCase();

  if (normalized.includes("device is locked")) {
    return {
      id: "iphone-locked",
      nextAction: "Unlock the iPhone and keep the screen active.",
    };
  }

  if (
    normalized.includes("could not connect to device") ||
    normalized.includes("remote automation")
  ) {
    return {
      id: "safari-remote-automation-not-authorized",
      nextAction:
        "Enable Safari Remote Automation on iPhone and run xcrun safaridriver --enable on the Mac.",
    };
  }

  return {
    id: "iphone-remote-runtime",
    nextAction: "Inspect the preserved runtime.",
  };
}

function redactSecrets(value) {
  return redactWebdriverMessage(value)
    .replaceAll(token, "[redacted]")
    .replace(/([?&]token=)[^&#\s]+/gi, "$1[redacted]");
}

function recordFromUnknown(value) {
  return value && typeof value === "object" ? value : null;
}

function runCommand(command, commandArgs) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    let stdout = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stderr, stdout });
      } else {
        reject(new Error(`${command} exited ${code}: ${stderr.slice(-500)}`));
      }
    });
  });
}
