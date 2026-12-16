#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { AiReferenceImages } from "../dist-electron/aiReferenceImages.js";
import { AiVideoJobs } from "../dist-electron/aiVideoJobs.js";
import { aiVideoJobStorePath } from "../dist-electron/aiVideoJobStore.js";
import { DatabaseSync } from "../dist-electron/sqliteDatabase.js";
import { WorkerRunner } from "../dist-electron/workerRunner.js";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const runtimeRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-ai-ref-smoke-"),
);
const readyAssets = [];

try {
  const references = new AiReferenceImages(runtimeRoot);
  const upload = await references.receive(
    new URL(
      "/api/ai-video/reference-images?filename=friend%20consent.png",
      "http://127.0.0.1:5188",
    ),
    requestFromBuffer(Buffer.from("reference-image-smoke")),
  );

  assert.equal(upload.ok, true);
  const uploaded = upload.payload.image;
  assert.match(uploaded.id, /^airef_[a-f0-9]{32}$/u);
  assert.equal(uploaded.name, "friend consent.png");
  assert.equal(uploaded.mimeType, "image/png");

  const manager = new AiVideoJobs({
    runtimeRoot,
    worker: new WorkerRunner({ dataDir: runtimeRoot, projectRoot }),
    onAssetReady: (assetId, playNext) => {
      readyAssets.push({ assetId, playNext });
    },
    resolveReferenceImages: (ids) => references.resolve(ids),
  });

  const blocked = manager.start({
    confirmedCost: true,
    mock: true,
    prompt: "AI reference smoke without consent",
    referenceImageIds: [uploaded.id],
  });
  assert.equal(blocked.status, "error");
  assert.match(blocked.error ?? "", /Reference image consent/u);
  assert.equal(manager.get(blocked.id), null);

  const job = manager.start({
    confirmedCost: true,
    mock: true,
    playNext: true,
    prompt:
      "AI reference smoke with moving crowd, no text overlays, no watermarks",
    referenceImageConsentConfirmed: true,
    referenceImageIds: [uploaded.id],
    seconds: 3,
    trackContext: {
      bpm: 128,
      contextSource: "metadata",
      contextSummary: "private party consent reference smoke",
      providerId: "manual-setlist",
      title: "Reference Consent Track",
      trackId: "manual:reference-consent",
    },
  });

  await waitFor(() => manager.get(job.id)?.status === "completed", 30000);
  const completed = manager.get(job.id);
  assert.equal(completed?.referenceImageConsentConfirmed, true);
  assert.deepEqual(completed?.referenceImageIds, [uploaded.id]);
  assert.equal(completed?.referenceImages?.[0]?.name, "friend consent.png");
  assert.equal(readyAssets.length, 1);
  assert.equal(readyAssets[0]?.assetId, completed?.assetId);
  assert.equal(readyAssets[0]?.playNext, true);

  const storeRaw = await fs.readFile(aiVideoJobStorePath(runtimeRoot), "utf8");
  assert.ok(storeRaw.includes(uploaded.id));
  assert.ok(storeRaw.includes("friend consent.png"));
  assert.ok(!storeRaw.includes(uploaded.filePath ?? "never-match"));

  const assetMetadata = readAssetMetadata(runtimeRoot, completed.assetId);
  const provider = assetMetadata.provider;
  const metadata = provider?.metadata ?? {};
  assert.equal(provider?.id, "ai-google");
  assert.equal(metadata.reference_image_consent_confirmed, true);
  assert.deepEqual(metadata.reference_image_ids, [uploaded.id]);
  assert.equal(metadata.reference_images?.[0]?.name, "friend consent.png");
  assert.equal(metadata.reference_images?.[0]?.mime_type, "image/png");
  assert.equal(
    metadata.track_links?.[0]?.canonicalTrackId,
    "manual:reference-consent",
  );
  assert.equal(metadata.track_context?.title, "Reference Consent Track");
  const trackLink = readTrackLink(runtimeRoot, "manual:reference-consent");
  assert.equal(trackLink.asset_id, completed.assetId);
  assert.equal(trackLink.created_from, `ai-google://${job.id}`);
  assert.equal(trackLink.source, "ai-google:manual");
  assert.equal(
    JSON.parse(trackLink.context_json).title,
    "Reference Consent Track",
  );
  assert.ok(!JSON.stringify(metadata.reference_images).includes(runtimeRoot));
  assert.ok(!JSON.stringify(metadata.reference_images).includes("filePath"));

  console.log(
    JSON.stringify(
      {
        ok: true,
        assetId: completed.assetId,
        consentPersisted: metadata.reference_image_consent_confirmed === true,
        referenceImageCount: metadata.reference_image_ids.length,
        storePathSafe: !storeRaw.includes(runtimeRoot),
        trackId: metadata.track_links?.[0]?.canonicalTrackId,
      },
      null,
      2,
    ),
  );
} finally {
  await fs.rm(runtimeRoot, { force: true, recursive: true });
}

function requestFromBuffer(buffer) {
  return Readable.from([buffer]);
}

function readAssetMetadata(runtimeRoot, assetId) {
  const database = new DatabaseSync(path.join(runtimeRoot, "library.sqlite3"));

  try {
    const row = database
      .prepare("SELECT metadata_json FROM assets WHERE id = ? LIMIT 1")
      .get(assetId);

    assert.ok(row, `missing asset row ${assetId}`);
    return JSON.parse(row.metadata_json);
  } finally {
    database.close();
  }
}

function readTrackLink(runtimeRoot, trackId) {
  const database = new DatabaseSync(path.join(runtimeRoot, "library.sqlite3"));

  try {
    const row = database
      .prepare(
        `
        SELECT links.asset_id, links.context_json, links.created_from, links.source
        FROM visual_asset_links AS links
        JOIN track_identifiers AS identifiers
          ON identifiers.canonical_track_id = links.canonical_track_id
        WHERE identifiers.value = ?
        LIMIT 1
        `,
      )
      .get(trackId);

    assert.ok(row, `missing track link ${trackId}`);
    return row;
  } finally {
    database.close();
  }
}

async function waitFor(predicate, timeoutMs) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (predicate()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error("Timed out waiting for AI reference provenance smoke.");
}
