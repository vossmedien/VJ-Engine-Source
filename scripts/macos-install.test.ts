import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMacDistribution } from "./macos-install.mjs";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => fs.rm(root, { force: true, recursive: true })),
  );
});

describe("installMacDistribution", () => {
  it("restores the previous app if the atomic candidate switch fails", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vj-install-test-"));
    roots.push(root);
    const candidatePath = path.join(root, "candidate.app");
    const installedPath = path.join(root, "Applications", "VJ Engine.app");
    const backupRoot = path.join(root, "backups");
    await seedApp(candidatePath, "candidate");
    await seedApp(installedPath, "previous");
    const rename = vi.fn(async (source: string, target: string) => {
      if (source.includes(".VJ Engine.install-")) {
        throw new Error("simulated switch failure");
      }
      await fs.rename(source, target);
    });
    const fsApi = { ...fs, rename };

    await expect(
      installMacDistribution({
        appPath: candidatePath,
        backupName: "previous.app",
        backupRoot,
        copyApp: (source: string, target: string) =>
          fs.cp(source, target, { recursive: true }),
        fsApi,
        installedPath,
        isRunning: async () => false,
        randomId: (() => {
          let id = 0;
          return () => String(++id);
        })(),
        verifyBundle: async () => undefined,
        verifyDistribution: async () => undefined,
        verifyProvenance: async () => undefined,
      }),
    ).rejects.toThrow("simulated switch failure");

    expect(await fs.readFile(path.join(installedPath, "marker"), "utf8")).toBe(
      "previous",
    );
    expect(
      await fs.readFile(
        path.join(backupRoot, "previous.app", "marker"),
        "utf8",
      ),
    ).toBe("previous");
    expect(
      (await fs.readdir(path.dirname(installedPath))).some((entry) =>
        entry.includes(".previous-"),
      ),
    ).toBe(false);
  });

  it("rolls back when the installed runtime smoke fails", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "vj-install-runtime-test-"),
    );
    roots.push(root);
    const candidatePath = path.join(root, "candidate.app");
    const installedPath = path.join(root, "Applications", "VJ Engine.app");
    const backupRoot = path.join(root, "backups");
    await seedApp(candidatePath, "candidate");
    await seedApp(installedPath, "previous");

    await expect(
      installMacDistribution({
        appPath: candidatePath,
        backupName: "previous.app",
        backupRoot,
        copyApp: (source: string, target: string) =>
          fs.cp(source, target, { recursive: true }),
        installedPath,
        isRunning: async () => false,
        randomId: (() => {
          let id = 0;
          return () => String(++id);
        })(),
        verifyBundle: async () => undefined,
        verifyDistribution: async () => undefined,
        verifyInstalledRuntime: async () => {
          throw new Error("runtime smoke failed");
        },
        verifyProvenance: async () => undefined,
      }),
    ).rejects.toThrow("runtime smoke failed");

    expect(await fs.readFile(path.join(installedPath, "marker"), "utf8")).toBe(
      "previous",
    );
    expect(
      (await fs.readdir(path.dirname(installedPath))).some(
        (entry) => entry.includes(".previous-") || entry.includes(".install-"),
      ),
    ).toBe(false);
  });
});

async function seedApp(appPath: string, marker: string): Promise<void> {
  await fs.mkdir(appPath, { recursive: true });
  await fs.writeFile(path.join(appPath, "marker"), marker);
}
