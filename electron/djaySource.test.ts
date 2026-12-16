import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DjaySource, readDjayDatabase } from "./djaySource";
import { DatabaseSync } from "./sqliteDatabase";

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

describe("djay Pro source", () => {
  it("reads the latest TSAF history row and resolves its local path read-only", async () => {
    const now = Date.UTC(2026, 7, 2, 12, 0, 0);
    const titleId = "1234567890abcdef1234567890abcdef";
    const databasePath = createDjayDatabase({
      history: tsafRecord([
        tsafString("VJ Engine Probe Pulse"),
        tsafKey("title"),
        tsafString("Local Fixture"),
        tsafKey("artist"),
        tsafString("history-row-1"),
        tsafKey("uuid"),
        tsafDouble(50),
        tsafKey("duration"),
        tsafDouble(2),
        tsafKey("deckNumber"),
        tsafDouble((now - Date.UTC(2001, 0, 1)) / 1_000),
        tsafKey("startTime"),
        tsafString("explorer"),
        tsafKey("originSourceID"),
        tsafTitleId(titleId),
      ]),
      location: tsafRecord([
        Buffer.from([0x21]),
        tsafString("file:///tmp/VJ%20Engine%20Probe.m4a"),
        tsafKey("sourceURIs"),
      ]),
      titleId,
    });
    const before = fs.readFileSync(databasePath);

    const snapshot = readDjayDatabase(databasePath, now, true);

    expect(snapshot.currentTrack).toMatchObject({
      artists: ["Local Fixture"],
      confidence: 0.84,
      deck: 2,
      durationMs: 50_000,
      providerId: "djay",
      providerTrackId: "history-row-1",
      source: "current",
      title: "VJ Engine Probe Pulse",
      uri: "/tmp/VJ Engine Probe.m4a",
    });
    expect(fs.readFileSync(databasePath)).toEqual(before);
  }, 30_000);

  it("does not report yesterday's history entry as the current track", () => {
    const now = Date.UTC(2026, 7, 2, 12, 0, 0);
    const databasePath = createDjayDatabase({
      history: tsafRecord([
        tsafString("Old Track"),
        tsafKey("title"),
        tsafString("Old Artist"),
        tsafKey("artist"),
        tsafDouble(180),
        tsafKey("duration"),
        tsafDouble((now - Date.UTC(2001, 0, 1)) / 1_000 - 86_400),
        tsafKey("startTime"),
      ]),
    });

    expect(readDjayDatabase(databasePath, now, true).currentTrack).toBeNull();
  });

  it("keeps only unplayed djay queue items in the persisted queue order", () => {
    const now = Date.UTC(2026, 7, 2, 12, 0, 0);
    const playedTitleId = "11111111111111111111111111111111";
    const nextTitleId = "22222222222222222222222222222222";
    const laterTitleId = "33333333333333333333333333333333";
    const databasePath = createDjayDatabase({
      history: tsafRecord([
        tsafString("Already Playing"),
        tsafKey("title"),
        tsafString("Current Artist"),
        tsafKey("artist"),
        tsafString("session-1"),
        tsafKey("sessionUUID"),
        tsafDouble(240),
        tsafKey("duration"),
        tsafDouble((now - Date.UTC(2001, 0, 1)) / 1_000),
        tsafKey("startTime"),
        tsafTitleId(playedTitleId),
      ]),
      queue: [
        {
          artist: "Current Artist",
          bpm: 128,
          title: "Already Playing",
          titleId: playedTitleId,
        },
        {
          artist: "Next Artist",
          bpm: 132,
          title: "Next Track",
          titleId: nextTitleId,
        },
        {
          artist: "Later Artist",
          bpm: 136,
          title: "Later Track",
          titleId: laterTitleId,
        },
      ],
    });

    const snapshot = readDjayDatabase(databasePath, now, true);

    expect(snapshot.upcomingTracks.map(({ title }) => title)).toEqual([
      "Next Track",
      "Later Track",
    ]);
    expect(snapshot.upcomingTracks[0]).toMatchObject({
      artists: ["Next Artist"],
      bpm: 132,
      confidence: 0.76,
      providerId: "djay",
      providerTrackId: nextTitleId,
      source: "queue",
      sourceText: "djay Queue (explorer)",
    });
  });

  it("only exposes current history while djay is running and selected", async () => {
    const now = Date.UTC(2026, 7, 2, 12, 0, 0);
    const databasePath = createDjayDatabase({
      history: tsafRecord([
        tsafString("Selected Track"),
        tsafKey("title"),
        tsafString("Selected Artist"),
        tsafKey("artist"),
        tsafDouble(240),
        tsafKey("duration"),
        tsafDouble((now - Date.UTC(2001, 0, 1)) / 1_000),
        tsafKey("startTime"),
      ]),
    });
    const source = new DjaySource({
      applicationPaths: [],
      databasePaths: [databasePath],
      isRunning: async () => true,
      now: () => now,
      processCacheMs: 0,
    });

    expect((await source.status()).currentTrack).toBeNull();
    source.setActive(true);
    const active = await source.status();

    expect(active).toMatchObject({
      available: true,
      connected: true,
      health: "ready",
      running: true,
    });
    expect(active.currentTrack?.title).toBe("Selected Track");
    source.setActive(false);
    expect((await source.status()).currentTrack).toBeNull();
  });
});

function createDjayDatabase(options: {
  history: Buffer;
  location?: Buffer;
  queue?: Array<{
    artist: string;
    bpm: number;
    title: string;
    titleId: string;
  }>;
  titleId?: string;
}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-djay-source-"));
  temporaryRoots.push(root);
  const databasePath = path.join(root, "MediaLibrary.db");
  const database = new DatabaseSync(databasePath);
  try {
    database.exec(`
      CREATE TABLE database2 (
        rowid INTEGER PRIMARY KEY,
        collection TEXT NOT NULL,
        key TEXT NOT NULL,
        data BLOB,
        metadata BLOB
      );
      CREATE TABLE secondaryIndex_mediaItemIndex (
        rowid INTEGER PRIMARY KEY,
        titleID TEXT,
        bpm REAL,
        musicalKeySignatureIndex INTEGER
      );
      CREATE TABLE view_queueView_page (
        pageKey TEXT PRIMARY KEY,
        "group" TEXT NOT NULL,
        prevPageKey TEXT,
        count INTEGER,
        data BLOB
      );
    `);
    database
      .prepare("INSERT INTO database2 (collection, key, data) VALUES (?, ?, ?)")
      .run("historySessionItems", "history-key", options.history);
    if (options.location && options.titleId) {
      database
        .prepare(
          "INSERT INTO database2 (collection, key, data) VALUES (?, ?, ?)",
        )
        .run("localMediaItemLocations", options.titleId, options.location);
    }
    const queueRowIds: number[] = [];
    options.queue?.forEach((item, index) => {
      const mediaResult = database
        .prepare(
          "INSERT INTO database2 (collection, key, data) VALUES (?, ?, ?)",
        )
        .run(
          "mediaItems",
          item.titleId,
          tsafRecord([
            tsafString(item.title),
            tsafKey("title"),
            tsafString(item.artist),
            tsafKey("artist"),
            tsafDouble(210 + index),
            tsafKey("duration"),
          ]),
        );
      database
        .prepare(
          `INSERT INTO secondaryIndex_mediaItemIndex
           (rowid, titleID, bpm, musicalKeySignatureIndex)
           VALUES (?, ?, ?, NULL)`,
        )
        .run(Number(mediaResult.lastInsertRowid), item.titleId, item.bpm);
      const queueResult = database
        .prepare(
          "INSERT INTO database2 (collection, key, data) VALUES (?, ?, ?)",
        )
        .run(
          "queueItems",
          `queue-${index + 1}`,
          tsafRecord([
            tsafString("queue-default"),
            tsafKey("queueUUID"),
            tsafTitleId(item.titleId),
            tsafString("explorer"),
            tsafKey("originSourceID"),
          ]),
        );
      queueRowIds.push(Number(queueResult.lastInsertRowid));
    });
    if (queueRowIds.length) {
      database
        .prepare(
          `INSERT INTO view_queueView_page
           (pageKey, "group", prevPageKey, count, data)
           VALUES ('queue-page-1', 'queue-default', NULL, ?, ?)`,
        )
        .run(queueRowIds.length, rowIdPage(queueRowIds));
    }
  } finally {
    database.close();
  }
  return databasePath;
}

function tsafRecord(parts: Buffer[]): Buffer {
  return Buffer.concat([Buffer.from("TSAF", "ascii"), ...parts]);
}

function tsafString(value: string): Buffer {
  return Buffer.concat([
    Buffer.from([0x08]),
    Buffer.from(value, "utf8"),
    Buffer.from([0]),
  ]);
}

function tsafKey(value: string): Buffer {
  return tsafString(value);
}

function tsafDouble(value: number): Buffer {
  const buffer = Buffer.alloc(8);
  buffer.writeDoubleLE(value);
  return buffer;
}

function tsafTitleId(value: string): Buffer {
  return Buffer.concat([
    Buffer.from([0x2b]),
    tsafString("ADCMediaItemTitleID"),
    tsafString(value),
  ]);
}

function rowIdPage(rowIds: number[]): Buffer {
  const buffer = Buffer.alloc(rowIds.length * 8);
  rowIds.forEach((rowId, index) =>
    buffer.writeBigUInt64LE(BigInt(rowId), index * 8),
  );
  return buffer;
}
