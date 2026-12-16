import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DatabaseSync } from "./sqliteDatabase";
import { EventSetDatabase } from "./eventSetDatabase";
import type { EventSetSummary, EventSetVersion } from "./eventSetContracts";
import {
  assertSqliteIntegrity,
  restoreVerifiedSqliteMigrationBackup,
} from "./sqliteMigrationBackup";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true });
});

const setId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const trackId = "33333333-3333-4333-8333-333333333333";

function summary(): EventSetSummary {
  return {
    id: setId,
    title: "100 Track Party",
    vjBrief: "Bright, rhythmic, no text",
    status: "PUBLISHED",
    versionId,
    versionNumber: 1,
    trackCount: 1,
    contentHash: "a".repeat(64),
    publishedAt: "2026-07-14T12:00:00.000Z",
    updatedAt: "2026-07-14T12:00:00.000Z",
  };
}

function version(): EventSetVersion {
  return {
    contractVersion: 1,
    id: versionId,
    eventSetId: setId,
    versionNumber: 1,
    status: "PUBLISHED",
    sourceType: "playlist",
    sourceRefId: "target-1",
    prompt: null,
    vjBrief: "Bright, rhythmic, no text",
    trackCount: 1,
    contentHash: "a".repeat(64),
    publishedAt: "2026-07-14T12:00:00.000Z",
    tracks: [
      {
        id: trackId,
        position: 0,
        canonicalKey: "isrc:DEABC1212345",
        recordingMbid: null,
        isrcs: ["DEABC1212345"],
        trackName: "Party Track",
        artistName: "DJ Test",
        albumName: "Test Album",
        originalYear: 1999,
        durationMs: 180_000,
        providerRefs: {
          spotify: {
            id: "1234567890123456789012",
            uri: "spotify:track:1234567890123456789012",
          },
        },
        metadataProvenance: ["musicbrainz"],
      },
    ],
  };
}

function seedLegacyDatabase(root: string): void {
  const database = new DatabaseSync(path.join(root, "library.sqlite3"));
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE assets (id TEXT PRIMARY KEY);
    INSERT INTO assets (id) VALUES ('asset-legacy');
    CREATE TABLE track_clip_links (
      track_id TEXT NOT NULL, asset_id TEXT NOT NULL REFERENCES assets(id),
      source TEXT NOT NULL, match_score REAL NOT NULL DEFAULT 1,
      created_from TEXT, context_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (track_id, asset_id, source)
    );
    INSERT INTO track_clip_links (track_id, asset_id, source)
    VALUES ('legacy-track', 'asset-legacy', 'youtube');
  `);
  database.close();
}

describe("EventSetDatabase", () => {
  it("backs up and migrates legacy links before caching immutable versions", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-event-set-db-"));
    roots.push(root);
    seedLegacyDatabase(root);
    const store = new EventSetDatabase(root);
    store.save(summary(), version());

    expect(store.list()).toEqual([
      expect.objectContaining({
        id: setId,
        latestVersionId: versionId,
        trackCount: 1,
      }),
    ]);
    expect(store.loadVersion(versionId)).toEqual(version());
    expect(store.activate({ eventSetId: setId, versionId })).toMatchObject({
      activeEventSetId: setId,
      activeVersionId: versionId,
      mode: "manual",
    });
    expect(store.setManualPosition(99).manualPosition).toBe(0);
    expect(
      store.resolveLiveTrack({
        id: "1234567890123456789012",
        uri: "spotify:track:1234567890123456789012",
        title: "Party Track",
        artists: [{ id: null, name: "DJ Test" }],
        album: null,
        durationMs: 180_000,
      }),
    ).toBe("isrc:DEABC1212345");

    expect(store.eventSetIdsMissingFrom([])).toEqual([setId]);
    store.removeEventSets([setId]);
    expect(store.list()).toEqual([]);
    expect(store.state()).toMatchObject({
      activeEventSetId: null,
      activeVersionId: null,
      manualPosition: 0,
      mode: "manual",
    });
    expect(store.loadVersion(versionId)).toBeNull();

    const database = new DatabaseSync(store.databaseFile());
    const legacyTable = database
      .prepare(
        `
      SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'track_clip_links'
    `,
      )
      .get();
    const migrated = database
      .prepare(
        `
      SELECT canonical_track_id FROM visual_asset_links WHERE asset_id = ?
    `,
      )
      .get("asset-legacy") as { canonical_track_id: string };
    const preservedTrack = database
      .prepare(
        `
      SELECT id FROM canonical_tracks WHERE id = ?
    `,
      )
      .get("isrc:DEABC1212345");
    const migration = database
      .prepare(`SELECT backup_path FROM vj_feature_migrations WHERE name = ?`)
      .get("event-sets-v1") as { backup_path: string };
    database.close();
    expect(legacyTable).toBeUndefined();
    expect(migrated.canonical_track_id).toBe("legacy:legacy-track");
    expect(preservedTrack).toBeDefined();
    expect(fs.readdirSync(path.join(root, "backups"))).toHaveLength(1);
    expect(migration.backup_path).toContain("library-pre-event-sets-");
    assertSqliteIntegrity(migration.backup_path);

    const restoredRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-event-set-restore-"),
    );
    roots.push(restoredRoot);
    const restoredPath = path.join(restoredRoot, "library.sqlite3");
    restoreVerifiedSqliteMigrationBackup({
      backupPath: migration.backup_path,
      targetPath: restoredPath,
    });

    const restored = new DatabaseSync(restoredPath);
    const restoredLegacy = restored
      .prepare("SELECT track_id, asset_id FROM track_clip_links")
      .get() as { track_id: string; asset_id: string };
    const eventSetTableBeforeRemigration = restored
      .prepare(
        `SELECT 1 FROM sqlite_master
         WHERE type = 'table' AND name = 'event_sets_local'`,
      )
      .get();
    restored.close();
    expect(restoredLegacy).toEqual({
      track_id: "legacy-track",
      asset_id: "asset-legacy",
    });
    expect(eventSetTableBeforeRemigration).toBeUndefined();

    const remigrated = new EventSetDatabase(restoredRoot);
    const remigratedDatabase = new DatabaseSync(remigrated.databaseFile());
    const restoredLink = remigratedDatabase
      .prepare(
        `SELECT canonical_track_id FROM visual_asset_links WHERE asset_id = ?`,
      )
      .get("asset-legacy") as { canonical_track_id: string };
    const restoredLegacyTable = remigratedDatabase
      .prepare(
        `SELECT 1 FROM sqlite_master
         WHERE type = 'table' AND name = 'track_clip_links'`,
      )
      .get();
    remigratedDatabase.close();
    expect(restoredLink.canonical_track_id).toBe("legacy:legacy-track");
    expect(restoredLegacyTable).toBeUndefined();
  });
});
