import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DatabaseSync } from "./sqliteDatabase";
import type { LibraryTrackChoice } from "./libraryTrackLinkTypes";
import {
  LibraryTrackLinkConflictError,
  readLibraryTrackLinkState,
  replaceManualLibraryTrackLinks,
} from "./libraryTrackLinkManagement";
import { trackLinkSourceKind } from "./libraryTrackLinks";

const roots: string[] = [];

describe("manual library track links", () => {
  afterEach(() => {
    for (const root of roots.splice(0)) {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it("allows an asset to remain unlinked", () => {
    const root = seedLibrary();
    const result = replaceManualLibraryTrackLinks(
      root,
      "asset_upload",
      { canonicalTrackIds: [], revision: 0 },
      choices,
    );

    expect(result).toMatchObject({ changed: false, links: [], revision: 0 });
  });

  it("atomically replaces only manual links and can clear them again", () => {
    const root = seedLibrary();
    const linked = replaceManualLibraryTrackLinks(
      root,
      "asset_upload",
      { canonicalTrackIds: ["track:one"], revision: 0 },
      choices,
    );

    expect(linked.revision).toBe(1);
    expect(linked.links).toHaveLength(1);
    expect(linked.links[0]).toMatchObject({
      canonicalTrackId: "track:one",
      manual: true,
    });

    const database = new DatabaseSync(path.join(root, "library.sqlite3"));
    try {
      database
        .prepare(
          `
          INSERT INTO visual_asset_links (
            canonical_track_id, asset_id, source, context_json
          ) VALUES ('track:two', 'asset_upload', 'ai-google:event-mode', '{}')
          `,
        )
        .run();
    } finally {
      database.close();
    }

    const cleared = replaceManualLibraryTrackLinks(
      root,
      "asset_upload",
      { canonicalTrackIds: [], revision: 1 },
      choices,
    );
    expect(cleared.revision).toBe(2);
    expect(cleared.links).toHaveLength(1);
    expect(cleared.links[0]).toMatchObject({
      canonicalTrackId: "track:two",
      automatic: true,
      manual: false,
    });
  });

  it("rejects a stale editor revision without changing links", () => {
    const root = seedLibrary();
    replaceManualLibraryTrackLinks(
      root,
      "asset_upload",
      { canonicalTrackIds: ["track:one"], revision: 0 },
      choices,
    );

    expect(() =>
      replaceManualLibraryTrackLinks(
        root,
        "asset_upload",
        { canonicalTrackIds: ["track:two"], revision: 0 },
        choices,
      ),
    ).toThrow(LibraryTrackLinkConflictError);
    expect(
      readLibraryTrackLinkState(root, "asset_upload").links[0].canonicalTrackId,
    ).toBe("track:one");
  });

  it("keeps imported manual provenance read-only on the receiving player", () => {
    expect(trackLinkSourceKind("uploads:manual")).toBe("manual");
    expect(trackLinkSourceKind("bundle:uploads:manual")).toBe("bundle");
  });
});

const choices: LibraryTrackChoice[] = [
  choice("track:one", "One"),
  choice("track:two", "Two"),
];

function choice(canonicalTrackId: string, title: string): LibraryTrackChoice {
  return {
    canonicalTrackId,
    title,
    artist: "Artist",
    label: `Artist - ${title}`,
    trackIds: [canonicalTrackId],
    origins: ["catalog"],
    isCurrent: false,
  };
}

function seedLibrary(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-track-links-"));
  roots.push(root);
  const database = new DatabaseSync(path.join(root, "library.sqlite3"));
  try {
    database.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE canonical_tracks (
        id TEXT PRIMARY KEY,
        canonical_key TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        artist TEXT NOT NULL
      );
      CREATE TABLE track_identifiers (
        canonical_track_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        identifier_type TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (provider, identifier_type, value)
      );
      CREATE TABLE visual_asset_links (
        canonical_track_id TEXT NOT NULL REFERENCES canonical_tracks(id),
        asset_id TEXT NOT NULL REFERENCES assets(id),
        source TEXT NOT NULL,
        match_score REAL NOT NULL DEFAULT 1,
        created_from TEXT,
        context_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (canonical_track_id, asset_id, source)
      );
      INSERT INTO assets (id, title) VALUES ('asset_upload', 'Upload');
      INSERT INTO canonical_tracks (id, canonical_key, title, artist) VALUES
        ('track:one', 'one', 'One', 'Artist'),
        ('track:two', 'two', 'Two', 'Artist');
    `);
  } finally {
    database.close();
  }
  return root;
}
