import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EventSetDatabase } from "./eventSetDatabase";
import type { EventSetSummary, EventSetVersion } from "./eventSetContracts";
import { eventSetAssetTitleAllowed } from "./eventSetPreparationAssets";
import { EventSetPreparationStore } from "./eventSetPreparationStore";
import { DatabaseSync } from "./sqliteDatabase";

const roots: string[] = [];
const setId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true });
});

describe("EventSetPreparationStore", () => {
  it("rejects instructional party titles from automatic Event Set assets", () => {
    expect(
      eventSetAssetTitleAllowed(
        "A Cinematic Party Aftermovie + Editing Breakdown (Sony A7S3)",
        "Bright party movement",
      ),
    ).toBe(false);
    expect(
      eventSetAssetTitleAllowed(
        "First Follower: Leadership Lessons from Dancing Guy",
        "Bright party movement",
      ),
    ).toBe(false);
    expect(
      eventSetAssetTitleAllowed(
        "Pixabay stormtrooper, dance, party, science fiction, movie",
        "Bright party movement",
      ),
    ).toBe(false);
  });

  it("persists coverage, recovers interrupted work, and verifies pool files", () => {
    const fixture = createFixture();
    fixture.link("track:a", "asset-a", "library");
    fixture.link("track:a", "asset-b", "pexels");
    const store = new EventSetPreparationStore(fixture.databasePath);
    const created = store.create({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 2, poolTarget: 2 },
    });

    expect(created).toMatchObject({
      status: "running",
      readyTracks: 1,
      totalTracks: 2,
      poolReady: 2,
      offlineReady: false,
    });
    const claimed = store.claimNext(created.id);
    expect(claimed).toMatchObject({ canonicalTrackId: "track:b", attempts: 1 });
    expect(store.recoverInterrupted()).toContain(created.id);
    expect(store.get(created.id)?.tasks[1]).toMatchObject({
      status: "queued",
      errorCode: "APP_RESTART_RECOVERY",
    });

    fixture.link("track:b", "asset-a", "library");
    fixture.link("track:b", "asset-b", "library");
    expect(store.claimNext(created.id)).toBeNull();
    expect(store.finishJob(created.id)).toMatchObject({
      status: "ready",
      readyTracks: 2,
      poolReady: 2,
      offlineReady: true,
    });

    fs.rmSync(fixture.assetPaths[0]);
    expect(store.get(created.id)).toMatchObject({
      status: "partial",
      errorCode: "LOCAL_ASSET_MISSING",
      readyTracks: 0,
      poolReady: 1,
      offlineReady: false,
      tasks: [
        expect.objectContaining({ status: "partial", linkedVisualCount: 1 }),
        expect.objectContaining({ status: "partial", linkedVisualCount: 1 }),
      ],
    });
  });

  it("cancels child work and explicitly reopens retries on resume", () => {
    const fixture = createFixture();
    const store = new EventSetPreparationStore(fixture.databasePath);
    const job = store.create({ eventSetId: setId, versionId });
    const task = store.claimNext(job.id);
    expect(task).not.toBeNull();
    store.attachRun(task!.id, "discovery", "curator-1");
    expect(store.claimPool(job.id)).toBe(1);
    store.attachPoolRun(job.id, "pool-run-1");

    expect(store.requestCancel(job.id)).toMatchObject({
      status: "cancelled",
      cancelRequested: true,
    });
    const resumed = store.resume(job.id);
    expect(resumed).toMatchObject({
      status: "running",
      cancelRequested: false,
      poolAttempts: 0,
      poolRunId: null,
      poolErrorCode: null,
    });
    expect(resumed.tasks[0]).toMatchObject({
      attempts: 0,
      discoveryRunId: null,
    });
  });

  it("updates pool progress when a task ingests a new ready asset", () => {
    const fixture = createFixture();
    fixture.setAssetStatus("asset-c", "pending");
    const store = new EventSetPreparationStore(fixture.databasePath);
    const job = store.create({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 1, poolTarget: 3 },
    });
    expect(job.poolReady).toBe(2);
    const task = store.claimNext(job.id);
    expect(task).not.toBeNull();

    fixture.setAssetStatus("asset-c", "ready");
    fixture.link("track:a", "asset-c", "pexels");
    store.finishTask(task!.id);

    expect(store.get(job.id)).toMatchObject({
      poolReady: 3,
      tasks: expect.arrayContaining([
        expect.objectContaining({ status: "ready" }),
      ]),
    });
  });

  it("prunes automatic asset reuse before measuring track coverage", () => {
    const fixture = createFixture(5);
    for (const suffix of ["a", "b", "c", "d", "e"]) {
      fixture.link(`track:${suffix}`, "asset-a", "youtube:library-fallback");
    }
    const store = new EventSetPreparationStore(fixture.databasePath);
    const job = store.create({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 1, poolTarget: 1 },
    });
    const database = new DatabaseSync(fixture.databasePath, { readOnly: true });
    const linked = database
      .prepare(
        "SELECT count(*) AS count FROM visual_asset_links WHERE asset_id = 'asset-a'",
      )
      .get() as { count: number };
    database.close();

    expect(linked.count).toBe(4);
    expect(job).toMatchObject({ totalTracks: 5, readyTracks: 4 });
  });

  it("keeps revisions monotonic across replacement jobs", () => {
    const fixture = createFixture();
    const store = new EventSetPreparationStore(fixture.databasePath);
    const first = store.create({ eventSetId: setId, versionId });
    const second = store.create({ eventSetId: setId, versionId });

    expect(first.revision).toBe(1);
    expect(second.revision).toBeGreaterThan(first.revision);
  });

  it("removes off-theme and gossip assets from links and the shared pool", () => {
    const fixture = createFixture();
    fixture.setAssetTitle("asset-a", "Halloween party with zombie dancers");
    fixture.setAssetTitle(
      "asset-b",
      "Celebrity caught drunk and can not walk properly",
    );
    fixture.link("track:a", "asset-a", "youtube:library-fallback");
    fixture.link("track:b", "asset-b", "pexels:library-fallback");
    const store = new EventSetPreparationStore(fixture.databasePath);

    const job = store.create({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 1, poolTarget: 1 },
    });
    const database = new DatabaseSync(fixture.databasePath, { readOnly: true });
    const linked = database
      .prepare("SELECT count(*) AS count FROM visual_asset_links")
      .get() as { count: number };
    const pool = database
      .prepare(
        `
        SELECT assets.id FROM event_set_pool_assets AS pool
        JOIN assets ON assets.id = pool.asset_id WHERE pool.version_id = ?
      `,
      )
      .all(versionId) as Array<{ id: string }>;
    database.close();

    expect(job.readyTracks).toBe(0);
    expect(linked.count).toBe(0);
    expect(pool).toEqual([{ id: "asset-c" }]);
  });

  it("removes unsuitable fallback links added while a job is running", () => {
    const fixture = createFixture();
    const store = new EventSetPreparationStore(fixture.databasePath);
    const job = store.create({ eventSetId: setId, versionId });
    fixture.setAssetTitle("asset-a", "Stormtrooper dance competition");
    fixture.link("track:a", "asset-a", "youtube:library-fallback");

    expect(store.refresh(job.id)?.tasks[0]).toMatchObject({
      linkedVisualCount: 0,
      status: "queued",
    });
  });

  it("does not count blocked asset tags as coverage or pool readiness", () => {
    const fixture = createFixture();
    fixture.tagAsset("asset-a", "off-theme");
    fixture.link("track:a", "asset-a", "pexels");
    const store = new EventSetPreparationStore(fixture.databasePath);

    const job = store.create({
      eventSetId: setId,
      versionId,
      config: { targetPerTrack: 1, poolTarget: 1 },
    });
    const database = new DatabaseSync(fixture.databasePath, { readOnly: true });
    const pool = database
      .prepare(
        "SELECT asset_id FROM event_set_pool_assets WHERE version_id = ?",
      )
      .all(versionId) as Array<{ asset_id: string }>;
    database.close();

    expect(job).toMatchObject({ readyTracks: 0, poolReady: 1 });
    expect(pool).toEqual([{ asset_id: "asset-b" }]);
  });
});

function createFixture(trackCount = 2) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "event-prep-store-"));
  roots.push(root);
  const databasePath = path.join(root, "library.sqlite3");
  const database = new DatabaseSync(databasePath);
  database.exec(`
    CREATE TABLE assets (
      id TEXT PRIMARY KEY, source_path TEXT NOT NULL, proxy_path TEXT,
      provider_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL, duplicate_of TEXT, quality_score REAL DEFAULT 0,
      score REAL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE tags (id TEXT PRIMARY KEY, label TEXT NOT NULL UNIQUE);
    CREATE TABLE asset_tags (
      asset_id TEXT NOT NULL, tag_id TEXT NOT NULL,
      PRIMARY KEY (asset_id, tag_id)
    );
  `);
  const assetPaths = ["asset-a.mp4", "asset-b.mp4", "asset-c.mp4"].map(
    (name) => {
      const file = path.join(root, name);
      fs.writeFileSync(file, "video");
      return file;
    },
  );
  for (const [index, file] of assetPaths.entries()) {
    database
      .prepare(
        `
      INSERT INTO assets (
        id, source_path, proxy_path, provider_id, title, status, quality_score
      ) VALUES (?, ?, ?, 'library', ?, 'ready', ?)
    `,
      )
      .run(
        `asset-${String.fromCharCode(97 + index)}`,
        file,
        file,
        `Party clip ${index + 1}`,
        90 - index,
      );
  }
  database.close();
  const eventSets = new EventSetDatabase(root);
  eventSets.save(summary(trackCount), version(trackCount));
  return {
    assetPaths,
    databasePath,
    link(track: string, asset: string, source: string) {
      const connection = new DatabaseSync(databasePath);
      connection
        .prepare(
          `
        INSERT INTO visual_asset_links (canonical_track_id, asset_id, source)
        VALUES (?, ?, ?)
      `,
        )
        .run(track, asset, source);
      connection.close();
    },
    setAssetStatus(asset: string, status: string) {
      const connection = new DatabaseSync(databasePath);
      connection
        .prepare("UPDATE assets SET status = ? WHERE id = ?")
        .run(status, asset);
      connection.close();
    },
    setAssetTitle(asset: string, title: string) {
      const connection = new DatabaseSync(databasePath);
      connection
        .prepare("UPDATE assets SET title = ? WHERE id = ?")
        .run(title, asset);
      connection.close();
    },
    tagAsset(asset: string, label: string) {
      const connection = new DatabaseSync(databasePath);
      const tagId = `tag-${label}`;
      connection
        .prepare("INSERT OR IGNORE INTO tags (id, label) VALUES (?, ?)")
        .run(tagId, label);
      connection
        .prepare(
          "INSERT OR IGNORE INTO asset_tags (asset_id, tag_id) VALUES (?, ?)",
        )
        .run(asset, tagId);
      connection.close();
    },
  };
}

function summary(trackCount = 2): EventSetSummary {
  return {
    id: setId,
    title: "Party",
    vjBrief: "Bright movement",
    status: "PUBLISHED",
    versionId,
    versionNumber: 1,
    trackCount,
    contentHash: "a".repeat(64),
    publishedAt: "2026-07-14T12:00:00.000Z",
    updatedAt: "2026-07-14T12:00:00.000Z",
  };
}

function version(trackCount = 2): EventSetVersion {
  return {
    contractVersion: 1,
    id: versionId,
    eventSetId: setId,
    versionNumber: 1,
    status: "PUBLISHED",
    sourceType: "playlist",
    sourceRefId: "source",
    prompt: null,
    vjBrief: "Bright movement",
    trackCount,
    contentHash: "a".repeat(64),
    publishedAt: "2026-07-14T12:00:00.000Z",
    tracks: Array.from({ length: trackCount }, (_, index) =>
      String.fromCharCode(97 + index),
    ).map((suffix, position) => ({
      id: `${position + 3}3333333-3333-4333-8333-333333333333`,
      position,
      canonicalKey: `track:${suffix}`,
      recordingMbid: null,
      isrcs: [],
      trackName: `Track ${suffix.toUpperCase()}`,
      artistName: "DJ Test",
      albumName: null,
      originalYear: null,
      durationMs: 180_000,
      providerRefs: {},
      metadataProvenance: ["musicbrainz"],
    })),
  };
}
