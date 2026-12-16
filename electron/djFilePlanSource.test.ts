import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { DatabaseSync } from "./sqliteDatabase";
import { DjFilePlanSource } from "./djFilePlanSource";
import type { DjSourceId } from "./trackSourceContracts";

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.chmodSync(path.join(root, "plan.sqlite"), 0o600);
    fs.rmSync(root, { force: true, recursive: true });
  }
});

describe("DJ SQLite plan sources", () => {
  it("loads Mixxx Auto DJ first without modifying its database", async () => {
    const databasePath = createDatabase((database) => {
      database.exec(`
        CREATE TABLE Playlists (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE library (
          id INTEGER PRIMARY KEY,
          title TEXT NOT NULL,
          artist TEXT,
          album TEXT,
          genre TEXT,
          bpm REAL,
          duration REAL
        );
        CREATE TABLE PlaylistTracks (
          playlist_id INTEGER NOT NULL,
          track_id INTEGER NOT NULL,
          position INTEGER NOT NULL
        );
        INSERT INTO Playlists VALUES (1, 'Auto DJ'), (99, 'Later crate');
        INSERT INTO library VALUES
          (10, 'First next', 'One', 'Night', 'Techno', 132, 301),
          (11, 'Second next', 'Two', 'Night', 'Techno', 134, 288),
          (12, 'Not queued first', 'Three', 'Other', 'House', 126, 250);
        INSERT INTO PlaylistTracks VALUES (1, 10, 1), (1, 11, 2), (99, 12, 1);
      `);
    });
    const before = fileFingerprint(databasePath);

    const status = await createSource("mixxx", databasePath).status();

    expect(status.health).toBe("ready");
    expect(status.upcomingTracks.map(({ title }) => title)).toEqual([
      "First next",
      "Second next",
      "Not queued first",
    ]);
    expect(status.upcomingTracks[0]).toMatchObject({
      artists: ["One"],
      bpm: 132,
      durationMs: 301_000,
      providerId: "mixxx",
      providerTrackId: "10",
      source: "plan",
    });
    expect(fileFingerprint(databasePath)).toEqual(before);
  });

  it.each(["djay", "engine-dj"] satisfies DjSourceId[])(
    "maps generic %s metadata in plan order and remains read-only",
    async (sourceId) => {
      const databasePath = createDatabase((database) => {
        database.exec(`
          CREATE TABLE queue_entries (
            trackId TEXT PRIMARY KEY,
            trackTitle TEXT NOT NULL,
            artistName TEXT,
            averageBpm REAL,
            totalTime INTEGER,
            musicalKey TEXT,
            filePath TEXT,
            sortOrder INTEGER
          );
          INSERT INTO queue_entries VALUES
            ('track-b', 'Closing Tool', 'Beta', 140, 244000, '8A', '/music/b.wav', 20),
            ('track-a', 'Opening Tool', 'Alpha', 136, 212000, '6A', '/music/a.wav', 10);
        `);
      });
      const before = fileFingerprint(databasePath);

      const status = await createSource(sourceId, databasePath).status();

      expect(status.upcomingTracks.map(({ title }) => title)).toEqual([
        "Opening Tool",
        "Closing Tool",
      ]);
      expect(status.upcomingTracks[0]).toMatchObject({
        artists: ["Alpha"],
        bpm: 136,
        durationMs: 212_000,
        musicalKey: "6A",
        providerId: sourceId,
        providerTrackId: "track-a",
        source: "plan",
        uri: "/music/a.wav",
      });
      expect(fileFingerprint(databasePath)).toEqual(before);
    },
  );

  it("does not turn Engine DJ's Information row into a track", async () => {
    const databasePath = createDatabase((database) => {
      database.exec(`
        CREATE TABLE Information (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL
        );
        CREATE TABLE Track (
          id INTEGER PRIMARY KEY,
          length INTEGER,
          bpm INTEGER,
          bpmAnalyzed REAL,
          path TEXT,
          title TEXT,
          artist TEXT,
          album TEXT,
          genre TEXT,
          remixer TEXT,
          uri TEXT
        );
        CREATE TABLE PreparelistEntity (
          id INTEGER PRIMARY KEY,
          trackId INTEGER,
          trackNumber INTEGER
        );
        INSERT INTO Information VALUES (1, 'Information');
      `);
    });

    const status = await createSource("engine-dj", databasePath).status();

    expect(status.health).toBe("needs-setup");
    expect(status.upcomingTracks).toEqual([]);
  });

  it("reads Engine DJ's prepare list in track-number order", async () => {
    const databasePath = createDatabase((database) => {
      database.exec(`
        CREATE TABLE Track (
          id INTEGER PRIMARY KEY,
          length INTEGER,
          bpm INTEGER,
          bpmAnalyzed REAL,
          path TEXT,
          title TEXT,
          artist TEXT,
          album TEXT,
          genre TEXT,
          remixer TEXT,
          uri TEXT
        );
        CREATE TABLE PreparelistEntity (
          id INTEGER PRIMARY KEY,
          trackId INTEGER,
          trackNumber INTEGER
        );
        INSERT INTO Track VALUES
          (1, 212000, 13600, 136.2, '/music/opening.wav', 'Opening Tool', 'Alpha', '', 'Techno', '', ''),
          (2, 244000, 14000, 140.1, '/music/closing.wav', 'Closing Tool', 'Beta', '', 'Techno', '', '');
        INSERT INTO PreparelistEntity VALUES (10, 2, 2), (11, 1, 1);
      `);
    });

    const status = await createSource("engine-dj", databasePath).status();

    expect(status.health).toBe("ready");
    expect(status.upcomingTracks.map(({ title }) => title)).toEqual([
      "Opening Tool",
      "Closing Tool",
    ]);
    expect(status.upcomingTracks[0]).toMatchObject({
      bpm: 136.2,
      durationMs: 212_000,
      providerTrackId: "1",
      uri: "/music/opening.wav",
    });
  });

  it("follows Engine DJ's linked playlist order", async () => {
    const databasePath = createDatabase((database) => {
      database.exec(`
        CREATE TABLE Track (
          id INTEGER PRIMARY KEY,
          length INTEGER,
          bpm INTEGER,
          bpmAnalyzed REAL,
          path TEXT,
          title TEXT,
          artist TEXT,
          album TEXT,
          genre TEXT,
          remixer TEXT,
          uri TEXT
        );
        CREATE TABLE Playlist (
          id INTEGER PRIMARY KEY,
          isPersisted BOOLEAN,
          lastEditTime INTEGER
        );
        CREATE TABLE PlaylistEntity (
          id INTEGER PRIMARY KEY,
          listId INTEGER,
          trackId INTEGER,
          nextEntityId INTEGER
        );
        INSERT INTO Track VALUES
          (1, 212000, 13600, 136.2, '/music/opening.wav', 'Opening Tool', 'Alpha', '', 'Techno', '', ''),
          (2, 224000, 13800, 138.1, '/music/middle.wav', 'Middle Tool', 'Beta', '', 'Techno', '', ''),
          (3, 244000, 14000, 140.1, '/music/closing.wav', 'Closing Tool', 'Gamma', '', 'Techno', '', '');
        INSERT INTO Playlist VALUES (7, 1, 1000);
        INSERT INTO PlaylistEntity VALUES
          (100, 7, 2, 300),
          (200, 7, 1, 100),
          (300, 7, 3, NULL);
      `);
    });

    const status = await createSource("engine-dj", databasePath).status();

    expect(status.upcomingTracks.map(({ title }) => title)).toEqual([
      "Opening Tool",
      "Middle Tool",
      "Closing Tool",
    ]);
  });
});

function createDatabase(seed: (database: DatabaseSync) => void): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-dj-plan-"));
  temporaryRoots.push(root);
  const databasePath = path.join(root, "plan.sqlite");
  const database = new DatabaseSync(databasePath);
  try {
    seed(database);
  } finally {
    database.close();
  }
  fs.chmodSync(databasePath, 0o400);
  return databasePath;
}

function createSource(
  id: "mixxx" | "djay" | "engine-dj",
  databasePath: string,
): DjFilePlanSource {
  return new DjFilePlanSource({
    id,
    name: id,
    applicationPaths: [],
    dataCandidates: [databasePath],
    format: "sqlite",
    setupHint: "fixture",
  });
}

function fileFingerprint(filePath: string): {
  hash: string;
  mtimeMs: number;
  size: number;
} {
  const stat = fs.statSync(filePath);
  return {
    hash: createHash("sha256").update(fs.readFileSync(filePath)).digest("hex"),
    mtimeMs: stat.mtimeMs,
    size: stat.size,
  };
}
