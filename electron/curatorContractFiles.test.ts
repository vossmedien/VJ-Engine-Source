import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CONTRACT_FILES = [
  "vj-event-sets-v1.openapi.json",
  "vj-event-sets-v1.schema.json",
] as const;

function readContract(root: string, file: string): string {
  return fs.readFileSync(path.join(root, "contracts", file), "utf8");
}

describe("Playlist Curator contract files", () => {
  const localRoot = path.resolve(".");

  it("contains the strict v1 event-set and OpenAPI contracts", () => {
    const schema = JSON.parse(
      readContract(localRoot, "vj-event-sets-v1.schema.json"),
    ) as { $defs?: Record<string, unknown> };
    const openapi = JSON.parse(
      readContract(localRoot, "vj-event-sets-v1.openapi.json"),
    ) as { openapi?: string; paths?: Record<string, unknown> };

    expect(schema.$defs).toMatchObject({
      EventSetList: expect.any(Object),
      EventSetVersion: expect.any(Object),
      PreparationUpdate: expect.any(Object),
      TrackPreparationBatch: expect.any(Object),
    });
    expect(openapi.openapi).toBe("3.1.0");
    expect(Object.keys(openapi.paths ?? {})).toHaveLength(6);
  });

  it("stays byte-identical to an explicitly supplied Playlist Curator checkout", () => {
    const curatorRoot = process.env.PLAYLIST_CURATOR_REPO;
    if (!curatorRoot) return;
    if (!fs.existsSync(path.join(curatorRoot, "contracts"))) return;

    for (const file of CONTRACT_FILES) {
      expect(readContract(localRoot, file)).toBe(
        readContract(curatorRoot, file),
      );
    }
  });
});
