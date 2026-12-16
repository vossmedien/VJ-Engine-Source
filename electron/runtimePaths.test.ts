import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureRuntimePaths } from "./runtimePaths";

const roots: string[] = [];

afterEach(() => {
  delete process.env.VJ_ENGINE_DATA_DIR;

  for (const root of roots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

describe("ensureRuntimePaths", () => {
  it("prevents macOS media indexing in the runtime and cache folders", () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "vj-runtime-"));
    roots.push(userData);

    const paths = ensureRuntimePaths(userData);

    expect(fs.existsSync(path.join(paths.root, ".metadata_never_index"))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(paths.cache, ".metadata_never_index"))).toBe(
      true,
    );
  });
});
