import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { DatabaseSync } from "./sqliteDatabase";

type CatalogModule = {
  summarizeNetworkSmokeCatalog: (
    runtimeRoot: string,
    options?: { sampleLimit?: number },
  ) => Record<string, unknown>;
};

const roots: string[] = [];
let catalogModule: CatalogModule;

beforeAll(async () => {
  // @ts-expect-error Smoke support files intentionally remain plain ESM.
  catalogModule = await import("../scripts/network-smoke-catalog.mjs");
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

describe("network smoke catalog summary", () => {
  it("aggregates provider yield with bounded secret-safe title samples", () => {
    const root = temporaryRoot();
    const database = new DatabaseSync(path.join(root, "library.sqlite3"));
    database.exec(`
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        duration_seconds REAL NOT NULL,
        source_path TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE provider_candidates (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        score REAL NOT NULL,
        url TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    database
      .prepare(`INSERT INTO assets VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        "asset-1",
        "pexels",
        "Crowd bearer hidden-token",
        "ready",
        42.1256,
        "/private/source.mp4",
        '{"secret":"not-for-report"}',
        "2026-07-14T00:00:00Z",
      );
    database
      .prepare(
        `INSERT INTO provider_candidates VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "candidate-1",
        "pexels",
        "Rejected https://example.test/video api_key=super-secret-value",
        "off-topic",
        0.12345,
        "https://example.test/private-url",
        '{"token":"not-for-report"}',
        "2026-07-14T00:00:00Z",
      );
    database.close();

    const summary = catalogModule.summarizeNetworkSmokeCatalog(root, {
      sampleLimit: 1,
    });
    const serialized = JSON.stringify(summary);

    expect(summary).toMatchObject({
      ok: true,
      providers: {
        pexels: {
          assets: {
            ready: {
              count: 1,
              durationSeconds: 42.126,
              samples: [
                { durationSeconds: 42.126, title: "Crowd bearer [redacted]" },
              ],
            },
          },
          candidates: {
            "off-topic": {
              count: 1,
              samples: [
                {
                  score: 0.123,
                  title: "Rejected [url] api_key=[redacted]",
                },
              ],
            },
          },
        },
      },
      totals: {
        assetCount: 1,
        candidateCount: 1,
        readyAssetCount: 1,
        readyAssetDurationSeconds: 42.126,
      },
    });
    expect(serialized).not.toContain("super-secret-value");
    expect(serialized).not.toContain("private-url");
    expect(serialized).not.toContain("not-for-report");
    expect(serialized).not.toContain("/private/source.mp4");
  });

  it("returns stable diagnostics for missing and incomplete databases", () => {
    const missingRoot = temporaryRoot();
    expect(catalogModule.summarizeNetworkSmokeCatalog(missingRoot)).toEqual({
      error: "catalog-database-unavailable",
      ok: false,
    });

    const incompleteRoot = temporaryRoot();
    const database = new DatabaseSync(
      path.join(incompleteRoot, "library.sqlite3"),
    );
    database.exec("CREATE TABLE assets (id TEXT PRIMARY KEY)");
    database.close();

    expect(catalogModule.summarizeNetworkSmokeCatalog(incompleteRoot)).toEqual({
      error: "catalog-schema-unavailable",
      ok: false,
    });
  });
});

function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-network-catalog-"));
  roots.push(root);
  return root;
}
