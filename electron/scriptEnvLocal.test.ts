import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const originalEnvFile = process.env.VJ_ENGINE_ENV_FILE;
const originalExisting = process.env.VJ_ENGINE_EXISTING_VALUE;
const originalSecret = process.env.VJ_ENGINE_SECRET_VALUE;
const originalCwd = process.cwd();

describe("script env local loader", () => {
  afterEach(() => {
    process.chdir(originalCwd);
    restoreEnv("VJ_ENGINE_ENV_FILE", originalEnvFile);
    restoreEnv("VJ_ENGINE_EXISTING_VALUE", originalExisting);
    restoreEnv("VJ_ENGINE_SECRET_VALUE", originalSecret);
  });

  it("loads local env files without overriding existing values", async () => {
    const helper = await loadHelper();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vj-env-local-"));
    const envPath = path.join(tempDir, ".env.local");

    try {
      process.chdir(tempDir);
      delete process.env.VJ_ENGINE_ENV_FILE;
      process.env.VJ_ENGINE_EXISTING_VALUE = "from-process";
      delete process.env.VJ_ENGINE_SECRET_VALUE;
      fs.writeFileSync(
        envPath,
        [
          "VJ_ENGINE_EXISTING_VALUE=from-file",
          "VJ_ENGINE_SECRET_VALUE='loaded-secret'",
          "# ignored comment",
          "invalid line",
        ].join("\n"),
      );

      const loaded = helper.loadEnvLocal(tempDir);

      expect(loaded).toEqual(["VJ_ENGINE_SECRET_VALUE"]);
      expect(process.env.VJ_ENGINE_EXISTING_VALUE).toBe("from-process");
      expect(process.env.VJ_ENGINE_SECRET_VALUE).toBe("loaded-secret");
    } finally {
      fs.rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("supports VJ_ENGINE_ENV_FILE as an explicit override candidate", async () => {
    const helper = await loadHelper();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vj-env-file-"));
    const envPath = path.join(tempDir, "custom.env");

    try {
      process.chdir(tempDir);
      delete process.env.VJ_ENGINE_SECRET_VALUE;
      process.env.VJ_ENGINE_ENV_FILE = envPath;
      fs.writeFileSync(envPath, "VJ_ENGINE_SECRET_VALUE=custom-secret\n");

      expect(helper.loadEnvLocal(tempDir)).toContain("VJ_ENGINE_SECRET_VALUE");
      expect(process.env.VJ_ENGINE_SECRET_VALUE).toBe("custom-secret");
    } finally {
      fs.rmSync(tempDir, { force: true, recursive: true });
    }
  });
});

async function loadHelper(): Promise<{
  loadEnvLocal: (projectRoot?: string) => string[];
}> {
  // @ts-expect-error Node helper modules are runtime-tested through Vitest.
  return import("../scripts/env-local.mjs");
}

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
    return;
  }

  process.env[key] = value;
}
