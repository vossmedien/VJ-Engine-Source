import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiVideoJobs } from "./aiVideoJobs";
import { DatabaseSync } from "./sqliteDatabase";
import type { WorkerRunResult, WorkerRunner } from "./workerRunner";

describe("AiVideoJobs duplicate ingest", () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGeminiKey;
    vi.restoreAllMocks();
  });

  it("uses the playable canonical asset and structured track link", async () => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          output_video: {
            data: Buffer.from("fake duplicate mp4").toString("base64"),
            type: "video",
          },
        }),
      ),
    );
    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-ai-dup-"));
    const onAssetReady = vi.fn();
    const worker = new ImmediateWorker("asset_duplicate", {
      duplicate_of: "asset_canonical",
      status: "duplicate",
    });
    seedCanonicalAsset(runtimeRoot, "asset_canonical", {
      provider: { metadata: { track_ids: ["spotify:track:old"] } },
    });

    try {
      const manager = new AiVideoJobs({
        runtimeRoot,
        worker: worker as unknown as WorkerRunner,
        onAssetReady,
      });
      const job = manager.start({
        confirmedCost: true,
        mock: false,
        prompt: "club crowd, moving camera, no still images",
        trackContext: {
          title: "Duplicate Track",
          trackId: "spotify:track:new",
        },
      });

      await waitFor(() => manager.get(job.id)?.status === "completed");
      const metadata = readCanonicalMetadata(runtimeRoot, "asset_canonical");
      const providerMetadata = metadata.provider?.metadata;
      expect(manager.get(job.id)?.assetId).toBe("asset_canonical");
      expect(onAssetReady).toHaveBeenCalledWith("asset_canonical", false);
      expect(providerMetadata?.track_ids).toBeUndefined();
      expect(providerMetadata?.track_id).toBeUndefined();
      expect(providerMetadata?.track_links).toEqual([
        expect.objectContaining({
          canonicalTrackId: "spotify:track:new",
          trackIds: ["spotify:track:new"],
          source: "manual",
        }),
      ]);
      expect(providerMetadata?.track_context).toMatchObject({
        title: "Duplicate Track",
        trackId: "spotify:track:new",
      });
    } finally {
      fs.rmSync(runtimeRoot, { force: true, recursive: true });
    }
  });
});

class ImmediateWorker {
  constructor(
    private readonly assetId: string,
    private readonly extraResult: Record<string, unknown>,
  ) {}

  runCancellable(): { cancel: () => void; promise: Promise<WorkerRunResult> } {
    return {
      cancel: vi.fn(),
      promise: Promise.resolve({
        code: 0,
        stderr: "",
        stdout: JSON.stringify([
          { asset_id: this.assetId, status: "ready", ...this.extraResult },
        ]),
      }),
    };
  }
}

function seedCanonicalAsset(
  runtimeRoot: string,
  assetId: string,
  metadata: Record<string, unknown>,
): void {
  const database = new DatabaseSync(path.join(runtimeRoot, "library.sqlite3"));
  try {
    database.exec(`
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT
      );
    `);
    database
      .prepare(
        `INSERT INTO assets (id, metadata_json, updated_at)
         VALUES (?, ?, CURRENT_TIMESTAMP)`,
      )
      .run(assetId, JSON.stringify(metadata));
  } finally {
    database.close();
  }
}

function readCanonicalMetadata(
  runtimeRoot: string,
  assetId: string,
): { provider?: { metadata?: Record<string, unknown> } } {
  const database = new DatabaseSync(path.join(runtimeRoot, "library.sqlite3"));
  try {
    const row = database
      .prepare("SELECT metadata_json FROM assets WHERE id = ? LIMIT 1")
      .get(assetId) as { metadata_json: string };
    return JSON.parse(row.metadata_json) as {
      provider?: { metadata?: Record<string, unknown> };
    };
  } finally {
    database.close();
  }
}

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for condition.");
}
