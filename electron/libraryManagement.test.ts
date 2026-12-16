import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import { afterEach, describe, expect, it } from "vitest";
import {
  acceptLibraryAssetReview,
  deleteLibraryAsset,
} from "./libraryManagement";

const temporaryRoots: string[] = [];

describe("library management deletion curation", () => {
  afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it("blocklists deleted YouTube clips so discovery will not fetch them again", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-delete-blocklist-"));
    temporaryRoots.push(root);
    const mediaPath = path.join(
      root,
      "cache",
      "assets",
      "asset_bad",
      "proxy.mp4",
    );
    fs.mkdirSync(path.dirname(mediaPath), { recursive: true });
    fs.writeFileSync(mediaPath, "video");
    seedLibrary(root, mediaPath);

    deleteLibraryAsset(root, "asset_bad");

    const database = new DatabaseSync(path.join(root, "library.sqlite3"));
    try {
      const block = database
        .prepare(
          `
          SELECT kind, value, reason
          FROM provider_blocklist
          WHERE provider_id = 'youtube'
          LIMIT 1
          `,
        )
        .get() as { kind: string; reason: string; value: string };
      const candidate = database
        .prepare(
          `
          SELECT status
          FROM provider_candidates
          WHERE provider_id = 'youtube' AND external_id = 'badclip0001'
          LIMIT 1
          `,
        )
        .get() as { status: string };

      expect(block).toEqual({
        kind: "video_id",
        reason: "Rejected from library by user",
        value: "badclip0001",
      });
      expect(candidate.status).toBe("user-rejected");
      expect(fs.existsSync(mediaPath)).toBe(false);
    } finally {
      database.close();
    }
  });

  it("marks review clips as user accepted without deleting the asset", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-accept-review-"));
    temporaryRoots.push(root);
    const mediaPath = path.join(
      root,
      "cache",
      "assets",
      "asset_bad",
      "proxy.mp4",
    );
    fs.mkdirSync(path.dirname(mediaPath), { recursive: true });
    fs.writeFileSync(mediaPath, "video");
    seedLibrary(root, mediaPath);

    acceptLibraryAssetReview(root, "asset_bad");

    const database = new DatabaseSync(path.join(root, "library.sqlite3"));
    try {
      const tags = database
        .prepare(
          `
          SELECT tags.label
          FROM tags
          JOIN asset_tags ON asset_tags.tag_id = tags.id
          WHERE asset_tags.asset_id = ?
          ORDER BY tags.label
          `,
        )
        .all("asset_bad") as Array<{ label: string }>;

      expect(tags.map((tag) => tag.label)).toEqual(["user-accepted"]);
      expect(fs.existsSync(mediaPath)).toBe(true);
    } finally {
      database.close();
    }
  });
});

function seedLibrary(root: string, mediaPath: string): void {
  const database = new DatabaseSync(path.join(root, "library.sqlite3"));

  try {
    database.exec(`
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        title TEXT NOT NULL,
        source_path TEXT,
        proxy_path TEXT,
        poster_path TEXT,
        thumbnail_path TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE TABLE downloads (
        id TEXT PRIMARY KEY,
        asset_id TEXT,
        provider_id TEXT NOT NULL,
        source_url TEXT NOT NULL,
        status TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE TABLE provider_blocklist (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        value TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(provider_id, kind, value)
      );
      CREATE TABLE provider_candidates (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        external_id TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        status TEXT NOT NULL,
        score REAL NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(provider_id, external_id)
      );
      CREATE TABLE tags (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL UNIQUE
      );
      CREATE TABLE asset_tags (
        asset_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        PRIMARY KEY (asset_id, tag_id)
      );
    `);
    database
      .prepare(
        `
        INSERT INTO assets (
          id, provider_id, title, source_path, proxy_path, metadata_json
        )
        VALUES (?, 'youtube', ?, ?, ?, '{}')
        `,
      )
      .run(
        "asset_bad",
        "Pitbull - Hotel Room Service (Official Video)",
        mediaPath,
        mediaPath,
      );
    database
      .prepare(
        `
        INSERT INTO downloads (
          id, asset_id, provider_id, source_url, status
        )
        VALUES (
          'dl_bad', 'asset_bad', 'youtube',
          'https://www.youtube.com/watch?v=badclip0001', 'ingested'
        )
        `,
      )
      .run();
    database
      .prepare(
        `
        INSERT INTO provider_candidates (
          id, provider_id, external_id, title, url, status
        )
        VALUES (
          'cand_bad', 'youtube', 'badclip0001',
          'Pitbull - Hotel Room Service (Official Video)',
          'https://www.youtube.com/watch?v=badclip0001', 'ready'
        )
        `,
      )
      .run();
    database
      .prepare("INSERT INTO tags (id, label) VALUES (?, ?), (?, ?)")
      .run("needs-review", "needs-review", "too-dark", "too-dark");
    database
      .prepare(
        `
        INSERT INTO asset_tags (asset_id, tag_id)
        VALUES ('asset_bad', 'needs-review'), ('asset_bad', 'too-dark')
        `,
      )
      .run();
  } finally {
    database.close();
  }
}
