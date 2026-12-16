import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  packagedRuntimeBuildSteps,
  verifyRuntimeBuildOutput,
} from "./package-runtime-build.mjs";

const roots = [];

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => fs.rm(root, { force: true, recursive: true })),
  );
});

describe("packaged runtime build", () => {
  it("writes renderer and Electron output only to the isolated stage", () => {
    const stageRoot = path.join(path.sep, "tmp", "vj-package-stage-test");
    const projectRoot = path.join(path.sep, "repo");
    const steps = packagedRuntimeBuildSteps(stageRoot, {
      nodeExecutable: "/verified/node24",
      projectRoot,
    });

    expect(steps).toHaveLength(3);
    expect(steps.every((step) => step.command === "/verified/node24")).toBe(
      true,
    );
    expect(steps[0]?.args[0]).toBe(
      path.join(projectRoot, "node_modules", "vite", "bin", "vite.js"),
    );
    expect(steps[1]?.args[0]).toBe(
      path.join(projectRoot, "node_modules", "typescript", "bin", "tsc"),
    );
    expect(steps[0]?.args).toContain(path.join(stageRoot, "dist"));
    expect(steps[1]?.args).toContain(path.join(stageRoot, "dist-electron"));
    expect(steps[0]?.args).toContain("production");
    expect(steps[1]?.args).toContain("electron/tsconfig.runtime.json");
    expect(steps[1]?.args).not.toContain("electron/tsconfig.json");
    expect(steps[2]?.args).toEqual([
      path.join(projectRoot, "scripts", "build-electron-preload.mjs"),
      "--out-dir",
      path.join(stageRoot, "dist-electron"),
    ]);
    expect(steps.flatMap((step) => step.args)).not.toContain("dist");
    expect(steps.flatMap((step) => step.args)).not.toContain("dist-electron");
  });

  it("accepts only JavaScript from the explicit runtime graph", async () => {
    const outputRoot = await runtimeOutput([
      "main.js",
      "preload.js",
      "library.js",
    ]);
    await expect(verifyRuntimeBuildOutput(outputRoot)).resolves.toMatchObject({
      ok: true,
    });
  });

  it.each([
    "foo.tests.js",
    "foo.fixture.js",
    "fooTestHelper.js",
    "fooTestHelper.chunk.js",
    "browserQaFixture-AbC123.js",
    "eventSetEndToEndFixture-prod.js",
  ])(
    "rejects forbidden emitted file %s even if TypeScript followed an import to it",
    async (forbidden) => {
      const outputRoot = await runtimeOutput([
        "main.js",
        "preload.js",
        forbidden,
      ]);
      await expect(verifyRuntimeBuildOutput(outputRoot)).rejects.toThrow(
        forbidden,
      );
    },
  );

  it("rejects source maps and missing explicit runtime entries", async () => {
    const mapped = await runtimeOutput([
      "main.js",
      "preload.js",
      "main.js.map",
    ]);
    await expect(verifyRuntimeBuildOutput(mapped)).rejects.toThrow(
      "main.js.map",
    );

    const missingPreload = await runtimeOutput(["main.js"]);
    await expect(verifyRuntimeBuildOutput(missingPreload)).rejects.toThrow(
      "preload.js",
    );
  });

  it("rejects a sandboxed preload with relative runtime requires", async () => {
    const outputRoot = await runtimeOutput(["main.js", "preload.js"]);
    await fs.writeFile(
      path.join(outputRoot, "preload.js"),
      'require("./playerStateTransport");\n',
    );

    await expect(verifyRuntimeBuildOutput(outputRoot)).rejects.toThrow(
      "relative require",
    );
  });
});

async function runtimeOutput(files) {
  const outputRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "vj-runtime-output-"),
  );
  roots.push(outputRoot);
  for (const file of files) {
    const target = path.join(outputRoot, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, "module.exports = {};\n");
  }
  return outputRoot;
}
