import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildLibraryTrackChoiceCatalog } from "./libraryTrackCatalog";
import { DatabaseSync } from "./sqliteDatabase";
import type { TrackSourcesStatus } from "./trackSourceContracts";

const roots: string[] = [];

describe("library track choice catalog", () => {
  afterEach(() => {
    for (const root of roots.splice(0)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("uses an authoritative DJ plan instead of unrelated Curator playback", () => {
    const root = seedCatalog();
    const catalog = buildLibraryTrackChoiceCatalog({
      runtimeRoot: root,
      trackSources: trackSources(),
    });

    expect(
      catalog.choices.find(
        (choice) => choice.canonicalTrackId === "track:event",
      ),
    ).toMatchObject({ origins: expect.arrayContaining(["event-set"]) });
    expect(
      catalog.choices.find(
        (choice) => choice.canonicalTrackId === "track:catalog",
      ),
    ).toMatchObject({ origins: expect.arrayContaining(["catalog"]) });
    expect(
      catalog.choices.find((choice) => choice.title === "DJ Deck Next"),
    ).toMatchObject({ origins: expect.arrayContaining(["dj-source"]) });
    expect(
      catalog.choices.find((choice) => choice.title === "Live Now"),
    ).toBeUndefined();
  });

  it("uses Curator playback when no DJ source is authoritative", () => {
    const root = seedCatalog();
    const status = trackSources();
    status.playbackSources = [];
    const catalog = buildLibraryTrackChoiceCatalog({
      runtimeRoot: root,
      trackSources: status,
    });

    expect(catalog.choices[0]).toMatchObject({
      artist: "Live Artist",
      isCurrent: true,
      origins: expect.arrayContaining(["current"]),
      title: "Live Now",
    });
  });

  it("merges adapter track IDs through a canonical ISRC identity", () => {
    const root = seedCatalog();
    const status = trackSources();
    const source = status.playbackSources![0];
    source.loadedTracks = [
      {
        artists: ["DJ Artist"],
        canonicalKey: "isrc:DEABC2612345",
        id: "virtualdj:deck-next",
        isrc: "DEABC2612345",
        providerId: "virtualdj",
        providerTrackId: "deck-next",
        source: "loaded-deck",
        title: "Signal",
      },
      {
        artists: ["DJ Artist"],
        canonicalKey: "isrc:DEABC2612345",
        id: "traktor:collection-9",
        isrc: "DEABC2612345",
        providerId: "traktor",
        providerTrackId: "collection-9",
        source: "plan",
        title: "Signal (Extended Mix)",
      },
    ];

    const catalog = buildLibraryTrackChoiceCatalog({
      runtimeRoot: root,
      trackSources: status,
    });
    const matching = catalog.choices.filter((choice) =>
      choice.trackIds.includes("isrc:DEABC2612345"),
    );

    expect(matching).toHaveLength(1);
    expect(matching[0]?.trackIds).toEqual(
      expect.arrayContaining(["virtualdj:deck-next", "traktor:collection-9"]),
    );
  });
});

function seedCatalog(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-track-catalog-"));
  roots.push(root);
  const database = new DatabaseSync(path.join(root, "library.sqlite3"));
  try {
    database.exec(`
      CREATE TABLE canonical_tracks (
        id TEXT PRIMARY KEY,
        canonical_key TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE track_identifiers (
        canonical_track_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        identifier_type TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (provider, identifier_type, value)
      );
      CREATE TABLE event_set_tracks_local (
        id TEXT PRIMARY KEY,
        version_id TEXT NOT NULL,
        canonical_track_id TEXT NOT NULL
      );
      CREATE TABLE event_set_runtime_state (
        id INTEGER PRIMARY KEY,
        active_version_id TEXT
      );
      INSERT INTO canonical_tracks VALUES
        ('track:event', 'event', 'Event Track', 'Event Artist', CURRENT_TIMESTAMP),
        ('track:catalog', 'catalog', 'Catalog Track', 'Catalog Artist', CURRENT_TIMESTAMP);
      INSERT INTO event_set_tracks_local VALUES ('event-track-id', 'version-one', 'track:event');
      INSERT INTO event_set_runtime_state VALUES (1, 'version-one');
    `);
  } finally {
    database.close();
  }
  return root;
}

function trackSources(): TrackSourcesStatus {
  return {
    curatorLive: {
      id: "playlist-curator",
      connected: true,
      enabled: true,
      currentTrack: {
        id: "spotify:track:live-now",
        providerId: "spotify",
        source: "current",
        title: "Live Now",
        artists: ["Live Artist"],
      },
      upcomingTracks: [],
    },
    manualSetlist: {
      id: "manual-setlist",
      activeIndex: null,
      activeTrack: null,
      configured: false,
      count: 0,
      sourceLabel: "",
      tracks: [],
    },
    playbackSources: [
      {
        authoritative: true,
        available: true,
        capabilities: {
          currentTrack: true,
          loadedDecks: true,
          upcomingTracks: true,
        },
        connected: true,
        currentTrack: null,
        health: "ready",
        id: "virtualdj",
        kind: "dj-software",
        loadedTracks: [
          {
            artists: ["DJ Artist"],
            id: "virtualdj:deck-next",
            providerId: "virtualdj",
            source: "loaded-deck",
            title: "DJ Deck Next",
          },
        ],
        name: "VirtualDJ",
        running: true,
        upcomingTracks: [],
      },
    ],
    songContexts: [],
    shazamkit: {
      id: "shazamkit",
      appServiceConfigured: false,
      appServiceStatusSource: "unknown",
      appServiceStatus: "unknown",
      available: false,
      canAttemptRecognition: false,
      bundleId: "com.vossmedien.vj-engine",
      configured: false,
      helperInstalled: false,
      mode: "missing-helper",
      note: "",
      requiredAppService: "ShazamKit",
    },
    shazamkitRecognizedTrack: null,
  };
}
