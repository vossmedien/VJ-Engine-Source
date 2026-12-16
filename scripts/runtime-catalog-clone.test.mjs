import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { cloneRuntimeCatalog } from "./runtime-catalog-clone.mjs";

const roots = [];

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => fs.rm(root, { force: true, recursive: true })),
  );
});

describe("runtime catalog clone", () => {
  it("backs up SQLite and rewrites cloned ready-asset paths", async () => {
    const fixture = await createCatalogFixture();
    const report = await cloneRuntimeCatalog({
      sourceRoot: fixture.source,
      targetRoot: fixture.target,
    });

    expect(report).toMatchObject({
      ok: true,
      assetDirectoryCount: 1,
      catalog: { readyAssetCount: 1, readyAssetDurationSeconds: 12 },
      pathReferencesToSource: 0,
      playableReadyAssetCount: 1,
      remoteTokenCopied: false,
    });
    const targetDatabasePath = path.join(fixture.target, "library.sqlite3");
    expect((await fs.stat(targetDatabasePath)).mode & 0o077).toBe(0);
    const sourceRow = readAsset(path.join(fixture.source, "library.sqlite3"));
    const targetRow = readAsset(targetDatabasePath);
    expect(sourceRow.title).toBe("Source title");
    expect(targetRow.proxy_path).toContain(fixture.target);
    expect(targetRow.proxy_path).not.toContain(fixture.source);
    expect(await fs.readFile(targetRow.proxy_path, "utf8")).toBe(
      "moving-video",
    );

    const targetDatabase = new DatabaseSync(targetDatabasePath);
    targetDatabase
      .prepare("UPDATE assets SET title = ? WHERE id = ?")
      .run("Target title", "asset_ready");
    targetDatabase.close();
    expect(readAsset(path.join(fixture.source, "library.sqlite3")).title).toBe(
      "Source title",
    );
  });

  it("refuses an existing target without changing it", async () => {
    const fixture = await createCatalogFixture();
    await fs.mkdir(fixture.target);
    await fs.writeFile(path.join(fixture.target, "sentinel"), "keep");

    await expect(
      cloneRuntimeCatalog({
        sourceRoot: fixture.source,
        targetRoot: fixture.target,
      }),
    ).rejects.toThrow("runtime-clone-target-exists");
    await expect(
      fs.readFile(path.join(fixture.target, "sentinel"), "utf8"),
    ).resolves.toBe("keep");
  });
});

async function createCatalogFixture() {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "vj-runtime-clone-test-"),
  );
  roots.push(root);
  const source = path.join(root, "source");
  const target = path.join(root, "target");
  const assetRoot = path.join(source, "cache", "assets", "asset_ready");
  const proxyPath = path.join(assetRoot, "proxy.mp4");
  await fs.mkdir(assetRoot, { recursive: true });
  await fs.writeFile(proxyPath, "moving-video");
  await fs.writeFile(path.join(source, "remote-token"), "must-not-copy");
  const database = new DatabaseSync(path.join(source, "library.sqlite3"));
  database.exec(`
    CREATE TABLE assets (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      status TEXT NOT NULL,
      duration_seconds REAL NOT NULL,
      source_path TEXT,
      proxy_path TEXT,
      poster_path TEXT,
      thumbnail_path TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE provider_candidates (
      id TEXT PRIMARY KEY,
      provider_id TEXT NOT NULL,
      status TEXT NOT NULL,
      title TEXT,
      score REAL,
      updated_at TEXT
    );
  `);
  database
    .prepare(
      `
      INSERT INTO assets (
        id, title, provider_id, status, duration_seconds,
        source_path, proxy_path, poster_path, thumbnail_path
      ) VALUES (?, ?, ?, 'ready', 12, ?, ?, NULL, NULL)
      `,
    )
    .run("asset_ready", "Source title", "local-folder", proxyPath, proxyPath);
  database
    .prepare(
      "INSERT INTO provider_candidates VALUES (?, ?, ?, ?, ?, datetime('now'))",
    )
    .run("candidate_1", "local-folder", "ready", "Candidate", 1);
  database.close();
  return { source, target };
}

function readAsset(databasePath) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return database.prepare("SELECT * FROM assets LIMIT 1").get();
  } finally {
    database.close();
  }
}
