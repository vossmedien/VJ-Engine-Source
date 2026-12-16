#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  generateDistinctUnlinkedVideo,
  migrateRuntime,
  readTrackRows,
  seedKnownTracks,
  selectClipForTrack,
} from "./manual-track-links-smoke-helpers.mjs";
import {
  createTailBuffer,
  delay,
  fetchWithTimeout,
  randomSuffix,
  remoteUrl,
  reserveLoopbackPort,
  shutdownChild,
  writePrivateJsonFile,
} from "./network-smoke-helpers.mjs";
import { electronLaunchArgs, root, run } from "./run-command.mjs";
import { generateRuntimeFixtureVideo } from "./runtime-video-fixtures.mjs";

const runtimeRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-manual-track-links-"),
);
const importedRuntimeRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-manual-track-links-imported-"),
);
const restoredRuntimeRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-manual-track-links-restored-"),
);
const artifactRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-manual-track-links-artifacts-"),
);
const temporaryRoots = [
  runtimeRoot,
  importedRuntimeRoot,
  restoredRuntimeRoot,
  artifactRoot,
];
const port = await reserveLoopbackPort();
const token = `manual-track-links-${randomSuffix()}`;
const sourceRoot = path.join(runtimeRoot, "fixtures");
const linkedSource = path.join(sourceRoot, "linked-upload.mp4");
const unlinkedSource = path.join(sourceRoot, "unlinked-upload.mp4");
const reportPath = path.resolve(
  root,
  process.env.MANUAL_TRACK_LINKS_REPORT ??
    "outputs/smokes/manual-track-links.report.json",
);
const outputTail = createTailBuffer();
const appExecutable = process.env.VJ_ENGINE_APP_EXECUTABLE?.trim() ?? "";
const bundlePath = path.join(artifactRoot, "manual-track-links-v2.zip");
const backupPath = path.join(artifactRoot, "manual-track-links-backup.tar.gz");
const trackFixtures = [
  {
    artist: "Smoke Artist",
    canonicalTrackId: "canonical:manual-smoke-a",
    key: "manual-smoke-a",
    providerTrackId: "spotify:track:manual-smoke-a",
    title: "Manual Smoke Song A",
  },
  {
    artist: "Smoke Artist",
    canonicalTrackId: "canonical:manual-smoke-b",
    key: "manual-smoke-b",
    providerTrackId: "spotify:track:manual-smoke-b",
    title: "Manual Smoke Song B",
  },
  {
    artist: "Smoke Artist",
    canonicalTrackId: "canonical:manual-smoke-c",
    key: "manual-smoke-c",
    providerTrackId: "spotify:track:manual-smoke-c",
    title: "Manual Smoke Song C",
  },
];
let child = null;
let closePromise = null;

try {
  await run("node", [
    "scripts/worker-cli.mjs",
    "-m",
    "vj_engine",
    "migrate",
    "--data-dir",
    runtimeRoot,
  ]);
  seedKnownTracks(runtimeRoot, trackFixtures);
  await generateRuntimeFixtureVideo({
    durationSeconds: 2,
    index: 31,
    outputPath: linkedSource,
  });
  await generateDistinctUnlinkedVideo(unlinkedSource);

  await startElectronRuntime();
  const unauthorized = await fetchWithTimeout(
    `http://127.0.0.1:${port}/api/library/track-catalog`,
  );
  assert(
    unauthorized.status === 401,
    "track catalog must require remote token",
  );

  const catalogPayload = await jsonRequest(
    remoteUrl(port, token, "/api/library/track-catalog"),
  );
  const trackChoices = trackFixtures.map((fixture) =>
    catalogPayload.result?.choices?.find(
      (choice) => choice.canonicalTrackId === fixture.canonicalTrackId,
    ),
  );
  assert(
    trackChoices.every(Boolean),
    "known smoke tracks missing from server catalog",
  );

  const session = await createUploadSession();
  assert(
    trackFixtures.every((fixture) =>
      session.trackChoices?.some(
        (choice) => choice.canonicalTrackId === fixture.canonicalTrackId,
      ),
    ),
    "upload session did not snapshot all known tracks",
  );

  const rejectedUnknown = await uploadFile(session, linkedSource, [
    "canonical:unknown",
  ]);
  assert(
    rejectedUnknown.response.status === 400 &&
      rejectedUnknown.payload.error === "unknown_track_choice",
    "session-external track id was not rejected",
  );

  const linkedAccepted = await uploadFile(session, linkedSource, [
    trackFixtures[0].canonicalTrackId,
    trackFixtures[1].canonicalTrackId,
  ]);
  assert(
    linkedAccepted.response.status === 202,
    "linked upload was not accepted",
  );
  const linkedFile = await waitForReadyFile(session, "linked-upload.mp4");

  const unlinkedAccepted = await uploadFile(session, unlinkedSource, []);
  assert(
    unlinkedAccepted.response.status === 202,
    "unlinked upload was not accepted",
  );
  const unlinkedFile = await waitForReadyFile(session, "unlinked-upload.mp4");

  const linkedState = await getTrackLinks(linkedFile.assetId);
  const unlinkedState = await getTrackLinks(unlinkedFile.assetId);
  assert(
    linkedState.links.length === 2,
    "linked upload does not have two structured links",
  );
  assert(
    linkedState.links.every((link) => link.manual === true) &&
      trackFixtures
        .slice(0, 2)
        .every((fixture) =>
          linkedState.links.some(
            (link) => link.canonicalTrackId === fixture.canonicalTrackId,
          ),
        ),
    "linked upload does not expose both manual canonical links",
  );
  assert(
    unlinkedState.links.length === 0,
    "unlinked upload unexpectedly has a link",
  );

  await postRemoteCommand({ command: "refresh-library" });
  const beforeRemovalSelections = trackFixtures.map((fixture) =>
    selectClipForTrack(runtimeRoot, fixture),
  );
  assert(
    beforeRemovalSelections[0].selectedClipId === linkedFile.assetId &&
      beforeRemovalSelections[1].selectedClipId === linkedFile.assetId,
    "linked upload was not selected for both assigned tracks",
  );
  assert(
    beforeRemovalSelections[2].selectedClipId !== linkedFile.assetId,
    "linked upload was not excluded for the unassigned track",
  );

  const removedSecondLink = await updateTrackLinks(linkedFile.assetId, {
    canonicalTrackIds: [trackFixtures[0].canonicalTrackId],
    revision: linkedState.revision,
  });
  assert(
    removedSecondLink.response.status === 200,
    "removing one manual link failed",
  );
  assert(
    removedSecondLink.payload.result.links.length === 1 &&
      removedSecondLink.payload.result.links[0].canonicalTrackId ===
        trackFixtures[0].canonicalTrackId,
    "second manual link was not removed",
  );
  const stale = await updateTrackLinks(linkedFile.assetId, {
    canonicalTrackIds: [],
    revision: linkedState.revision,
  });
  assert(
    stale.response.status === 409 &&
      stale.payload.error === "track_link_revision_conflict",
    "stale track editor write did not return 409",
  );

  await postRemoteCommand({ command: "refresh-library" });
  const status = await jsonRequest(
    remoteUrl(port, token, "/api/remote/status"),
  );
  const linkedClip = status.libraryClips?.find(
    (clip) => clip.assetId === linkedFile.assetId,
  );
  const unlinkedClip = status.libraryClips?.find(
    (clip) => clip.assetId === unlinkedFile.assetId,
  );
  assert(linkedClip, "linked upload missing from actual Electron Library");
  assert(unlinkedClip, "unlinked upload missing from actual Electron Library");
  assert(
    linkedClip.trackIds?.includes(trackFixtures[0].providerTrackId) &&
      !linkedClip.trackIds?.includes(trackFixtures[1].providerTrackId),
    "compatible player track id was not retained",
  );
  assert(
    Array.isArray(linkedClip.trackLinks) && linkedClip.trackLinks.length === 1,
    "structured player track links were not loaded",
  );
  assert(
    !unlinkedClip.trackIds?.length && !unlinkedClip.trackLinks?.length,
    "unlinked player clip is not clean",
  );

  const postRemovalTrackB = selectClipForTrack(runtimeRoot, trackFixtures[1]);
  assert(
    postRemovalTrackB.selectedClipId !== linkedFile.assetId,
    "removed track still selects the linked upload",
  );

  const firstShutdown = await stopElectronRuntime();
  await startElectronRuntime();
  const restartedState = await getTrackLinks(linkedFile.assetId);
  assert(
    restartedState.links.length === 1 &&
      restartedState.links[0].canonicalTrackId ===
        trackFixtures[0].canonicalTrackId,
    "manual link did not survive Electron restart",
  );
  const restartedStatus = await jsonRequest(
    remoteUrl(port, token, "/api/remote/status"),
  );
  assert(
    restartedStatus.libraryClips?.some(
      (clip) =>
        clip.assetId === linkedFile.assetId && clip.trackLinks?.length === 1,
    ),
    "restarted Electron Library did not hydrate the manual link",
  );
  const secondShutdown = await stopElectronRuntime();

  await run("node", [
    "scripts/worker-cli.mjs",
    "-m",
    "vj_engine",
    "sync",
    "export",
    "--data-dir",
    runtimeRoot,
    "--output",
    bundlePath,
  ]);
  await migrateRuntime(importedRuntimeRoot);
  await run("node", [
    "scripts/worker-cli.mjs",
    "-m",
    "vj_engine",
    "sync",
    "import",
    bundlePath,
    "--data-dir",
    importedRuntimeRoot,
  ]);
  const importedLinks = readTrackRows(importedRuntimeRoot, linkedFile.assetId);
  assert(
    importedLinks.some(
      (link) => link.track_id === trackFixtures[0].canonicalTrackId,
    ) &&
      importedLinks.every((link) => String(link.source).startsWith("bundle:")),
    "bundle v2 import did not restore the canonical read-only link",
  );
  const importedTrackA = selectClipForTrack(
    importedRuntimeRoot,
    trackFixtures[0],
  );
  const importedTrackB = selectClipForTrack(
    importedRuntimeRoot,
    trackFixtures[1],
  );
  assert(
    importedTrackA.selectedClipId === linkedFile.assetId &&
      importedTrackB.selectedClipId !== linkedFile.assetId,
    "imported runtime did not preserve offline exact selection",
  );

  await run("node", [
    "scripts/library-backup.mjs",
    "backup",
    "--data-dir",
    runtimeRoot,
    "--output",
    backupPath,
  ]);
  await run("node", [
    "scripts/library-backup.mjs",
    "restore",
    "--backup",
    backupPath,
    "--data-dir",
    restoredRuntimeRoot,
    "--force",
  ]);
  const restoredLinks = readTrackRows(restoredRuntimeRoot, linkedFile.assetId);
  const restoredTrackA = selectClipForTrack(
    restoredRuntimeRoot,
    trackFixtures[0],
  );
  assert(
    restoredLinks.some(
      (link) => link.track_id === trackFixtures[0].canonicalTrackId,
    ) && restoredTrackA.selectedClipId === linkedFile.assetId,
    "full backup restore did not preserve the manual link and selection",
  );

  const report = {
    ok: true,
    runtime: appExecutable ? "installed-app" : "workspace-electron",
    api: {
      conflictStatus: stale.response.status,
      unknownChoiceStatus: rejectedUnknown.response.status,
      unauthorizedStatus: unauthorized.status,
    },
    library: {
      linkedAssetId: linkedFile.assetId,
      linkedTrackIds: linkedClip.trackIds,
      structuredLinkCount: linkedClip.trackLinks.length,
      unlinkedAssetId: unlinkedFile.assetId,
      unlinkedTrackCount: unlinkedClip.trackIds?.length ?? 0,
    },
    playerSelection: {
      assignedTrackA: beforeRemovalSelections[0].selectedClipId,
      assignedTrackB: beforeRemovalSelections[1].selectedClipId,
      unassignedTrackC: beforeRemovalSelections[2].selectedClipId,
      removedTrackB: postRemovalTrackB.selectedClipId,
    },
    persistence: {
      restartLinkCount: restartedState.links.length,
      bundleImportedLinkCount: importedLinks.length,
      backupRestoredLinkCount: restoredLinks.length,
    },
    shutdown: [firstShutdown, secondShutdown],
  };
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await writePrivateJsonFile(reportPath, report);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  const report = {
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    outputTail: outputTail.value(),
  };
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await writePrivateJsonFile(reportPath, report);
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  if (child && closePromise) {
    await shutdownChild(child, closePromise).catch(() => undefined);
  }
  if (process.env.KEEP_MANUAL_TRACK_LINKS_RUNTIME !== "1") {
    await Promise.all(
      temporaryRoots.map((temporaryRoot) =>
        fs.rm(temporaryRoot, { recursive: true, force: true }),
      ),
    );
  }
}

async function startElectronRuntime() {
  child = spawn(
    appExecutable || "pnpm",
    appExecutable ? [] : electronLaunchArgs(),
    {
      cwd: root,
      detached: true,
      env: {
        ...process.env,
        VJ_ENGINE_DATA_DIR: runtimeRoot,
        VJ_ENGINE_REMOTE_BIND_HOST: "127.0.0.1",
        VJ_ENGINE_REMOTE_DEBUGGING_PORT: "",
        VJ_ENGINE_REMOTE_PORT: String(port),
        VJ_ENGINE_REMOTE_TOKEN: token,
        VJ_ENGINE_TRACK_PREGEN_DISCOVERY: "0",
        VJ_ENGINE_TRACK_PREGEN_INCLUDE_AI: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  closePromise = new Promise((resolve) => {
    child.on("close", (code, signal) => resolve({ code, signal }));
  });
  child.stdout.on("data", (chunk) => outputTail.push(chunk));
  child.stderr.on("data", (chunk) => outputTail.push(chunk));
  await waitForRemoteReady();
}

async function stopElectronRuntime() {
  const shutdown = await shutdownChild(child, closePromise);
  child = null;
  closePromise = null;
  return shutdown;
}

async function waitForRemoteReady() {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 60_000) {
    try {
      const payload = await jsonRequest(
        remoteUrl(port, token, "/api/remote/status"),
      );
      if (payload.ok && payload.remote?.enabled) return;
    } catch {
      // Actual Electron runtime is still starting.
    }
    await delay(250);
  }
  throw new Error("actual Electron remote did not become ready");
}

async function createUploadSession() {
  const payload = await jsonRequest(
    remoteUrl(port, token, "/api/uploads/sessions"),
    {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json" },
    },
  );
  assert(
    payload.session?.id && payload.session?.uploadToken,
    "upload session missing",
  );
  return payload.session;
}

async function uploadFile(session, sourcePath, trackIds) {
  const bytes = await fs.readFile(sourcePath);
  const url = new URL(
    `http://127.0.0.1:${port}/api/uploads/${encodeURIComponent(session.id)}/files`,
  );
  url.searchParams.set("uploadToken", session.uploadToken);
  url.searchParams.set("filename", path.basename(sourcePath));
  for (const trackId of trackIds) url.searchParams.append("track", trackId);
  const response = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: {
        "content-length": String(bytes.length),
        "content-type": "video/mp4",
      },
      body: bytes,
    },
    30_000,
  );
  return { response, payload: await response.json() };
}

async function waitForReadyFile(session, filename) {
  const startedAt = Date.now();
  let last = null;
  while (Date.now() - startedAt < 120_000) {
    const url = new URL(
      `http://127.0.0.1:${port}/api/uploads/${encodeURIComponent(session.id)}`,
    );
    url.searchParams.set("uploadToken", session.uploadToken);
    const payload = await jsonRequest(url);
    last = payload.session?.files?.find((file) => file.name === filename);
    if (last?.status === "ready" && last.assetId) return last;
    if (last?.status === "error") {
      throw new Error(`upload ingest failed: ${JSON.stringify(last)}`);
    }
    await delay(500);
  }
  throw new Error(`upload did not become ready: ${JSON.stringify(last)}`);
}

async function getTrackLinks(assetId) {
  const payload = await jsonRequest(
    remoteUrl(
      port,
      token,
      `/api/library/assets/${encodeURIComponent(assetId)}/track-links`,
    ),
  );
  return payload.result;
}

async function updateTrackLinks(assetId, update) {
  const url = remoteUrl(
    port,
    token,
    `/api/library/assets/${encodeURIComponent(assetId)}/track-links`,
  );
  const response = await fetchWithTimeout(url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(update),
  });
  return { response, payload: await response.json() };
}

async function postRemoteCommand(command) {
  return jsonRequest(remoteUrl(port, token, "/api/remote/command"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(command),
  });
}

async function jsonRequest(url, options = {}) {
  const response = await fetchWithTimeout(url, options, 20_000);
  const payload = await response.json();
  if (!response.ok || payload.ok === false) {
    throw new Error(
      `request failed ${response.status}: ${JSON.stringify(payload)}`,
    );
  }
  return payload;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
