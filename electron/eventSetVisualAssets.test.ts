import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EventSetVisualAssets } from "./eventSetVisualAssets";
import { DatabaseSync } from "./sqliteDatabase";

const roots: string[] = [];
afterEach(() =>
  roots.splice(0).forEach((root) =>
    fs.rmSync(root, {
      recursive: true,
      force: true,
    }),
  ),
);

describe("EventSetVisualAssets", () => {
  it("returns only locally available exact and pool proxies", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "event-assets-"));
    roots.push(root);
    const proxy = path.join(root, "asset.mp4");
    fs.writeFileSync(proxy, "video");
    const database = new DatabaseSync(path.join(root, "library.sqlite3"));
    database.exec(`
      CREATE TABLE assets (
        id TEXT PRIMARY KEY, status TEXT, duplicate_of TEXT, proxy_path TEXT,
        quality_score REAL, updated_at TEXT
      );
      CREATE TABLE visual_asset_links (
        canonical_track_id TEXT, asset_id TEXT, match_score REAL
      );
      CREATE TABLE event_set_pool_assets (version_id TEXT, asset_id TEXT);
    `);
    database
      .prepare(
        `
      INSERT INTO assets VALUES ('asset-a', 'ready', NULL, ?, 1, CURRENT_TIMESTAMP)
    `,
      )
      .run(proxy);
    database
      .prepare(
        `
      INSERT INTO visual_asset_links VALUES ('canonical:one', 'asset-a', 1)
    `,
      )
      .run();
    database
      .prepare(
        `
      INSERT INTO event_set_pool_assets VALUES ('version-one', 'asset-a')
    `,
      )
      .run();
    database.close();

    const assets = new EventSetVisualAssets(root);
    expect(assets.forTrack("canonical:one")).toEqual(["asset-a"]);
    expect(assets.forPool("version-one")).toEqual(["asset-a"]);
  });
});
