import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadEnvLocal } from "./envLocal";

const originalEnvFile = process.env.VJ_ENGINE_ENV_FILE;
const originalSecret = process.env.VJ_ENGINE_USER_SECRET;

describe("packaged app env loader", () => {
  afterEach(() => {
    restoreEnv("VJ_ENGINE_ENV_FILE", originalEnvFile);
    restoreEnv("VJ_ENGINE_USER_SECRET", originalSecret);
  });

  it("loads a private env file from the Electron user-data directory", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-user-env-"));
    const projectRoot = path.join(root, "app");
    const userDataPath = path.join(root, "user-data");
    fs.mkdirSync(projectRoot);
    fs.mkdirSync(userDataPath);
    fs.writeFileSync(
      path.join(userDataPath, ".env.local"),
      "VJ_ENGINE_USER_SECRET=user-data-secret\n",
      { mode: 0o600 },
    );
    delete process.env.VJ_ENGINE_ENV_FILE;
    delete process.env.VJ_ENGINE_USER_SECRET;

    try {
      expect(loadEnvLocal(projectRoot, userDataPath)).toContain(
        "VJ_ENGINE_USER_SECRET",
      );
      expect(process.env.VJ_ENGINE_USER_SECRET).toBe("user-data-secret");
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it("keeps an explicit env file ahead of user-data configuration", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-explicit-env-"));
    const userDataPath = path.join(root, "user-data");
    const explicitPath = path.join(root, "explicit.env");
    fs.mkdirSync(userDataPath);
    fs.writeFileSync(
      path.join(userDataPath, ".env.local"),
      "VJ_ENGINE_USER_SECRET=user-data-secret\n",
    );
    fs.writeFileSync(explicitPath, "VJ_ENGINE_USER_SECRET=explicit-secret\n");
    process.env.VJ_ENGINE_ENV_FILE = explicitPath;
    delete process.env.VJ_ENGINE_USER_SECRET;

    try {
      expect(loadEnvLocal(root, userDataPath)).toContain(
        "VJ_ENGINE_USER_SECRET",
      );
      expect(process.env.VJ_ENGINE_USER_SECRET).toBe("explicit-secret");
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it("does not inherit a project checkout env file for an installed app", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-packaged-env-"));
    const projectRoot = path.join(root, "app");
    const userDataPath = path.join(root, "user-data");
    fs.mkdirSync(projectRoot);
    fs.mkdirSync(userDataPath);
    fs.writeFileSync(
      path.join(projectRoot, ".env.local"),
      "VJ_ENGINE_USER_SECRET=checkout-secret\n",
    );
    delete process.env.VJ_ENGINE_ENV_FILE;
    delete process.env.VJ_ENGINE_USER_SECRET;

    try {
      expect(
        loadEnvLocal(projectRoot, userDataPath, { allowProjectEnv: false }),
      ).not.toContain("VJ_ENGINE_USER_SECRET");
      expect(process.env.VJ_ENGINE_USER_SECRET).toBeUndefined();
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });
});

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
    return;
  }
  process.env[key] = value;
}
