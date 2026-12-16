import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { productionPackageIgnorePatterns } from "./package-inventory.mjs";
import { isForbiddenRuntimeEntry } from "./package-runtime-policy.mjs";

describe("production package policy", () => {
  it("compiles only the explicit Electron runtime entry graph without source maps", () => {
    const configPath = path.resolve(
      __dirname,
      "../electron/tsconfig.runtime.json",
    );
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const parsed = ts.parseJsonConfigFileContent(
      config,
      ts.sys,
      path.dirname(configPath),
      undefined,
      configPath,
    );
    const rootFiles = parsed.fileNames
      .map((filePath) => path.relative(path.dirname(configPath), filePath))
      .sort();
    const program = ts.createProgram(parsed.fileNames, parsed.options);
    const runtimeGraph = program
      .getSourceFiles()
      .map((sourceFile) => sourceFile.fileName)
      .filter((filePath) => filePath.startsWith(path.dirname(configPath)))
      .map((filePath) =>
        path
          .relative(path.dirname(configPath), filePath)
          .replaceAll(path.sep, "/"),
      );

    expect(config.compilerOptions.sourceMap).toBe(false);
    expect(config.files).toEqual(["main.ts", "preload.ts"]);
    expect(config.include).toEqual([]);
    expect(rootFiles).toEqual(["main.ts", "preload.ts"]);
    const emittedRuntimeGraph = runtimeGraph.map((filePath) =>
      filePath.replace(/\.[cm]?tsx?$/u, ".js"),
    );
    expect(emittedRuntimeGraph.filter(isForbiddenRuntimeEntry)).toEqual([]);
  }, 30_000);

  it("uses pruning and ASAR while unpacking executable runtime resources", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "package-macos.mjs"),
      "utf8",
    );
    const releaseEntrySource = fs.readFileSync(
      path.resolve(__dirname, "release-entry.mjs"),
      "utf8",
    );
    const releaseLockCliSource = fs.readFileSync(
      path.resolve(__dirname, "release-lock-cli.mjs"),
      "utf8",
    );

    expect(source).toContain("prune: true");
    expect(source).toContain("ignore: productionPackageIgnorePatterns");
    expect(source).toContain('unpack: "**/{.**,**}/**/*.node"');
    expect(source).toContain('unpackDir: "{worker,scripts}"');
    expect(source).toContain('"build-provenance.json"');
    expect(source).toContain('"--frozen-lockfile"');
    expect(source).toContain("verifyPackagedAppInventory");
    expect(source).toContain("verifyMacBundleIdentity");
    expect(source).toContain("writePackageEvidence");
    expect(releaseEntrySource).toContain("archivePackageReleaseArtifacts");
    expect(releaseEntrySource).toContain("VJ_ENGINE_RELEASE_LOCK_TOKEN");
    expect(releaseLockCliSource).toContain("assertOwnedReleaseLock");
    expect(source).toContain("assertReleaseLeafBootstrap");
    expect(source).toContain("releaseBootstrap.archiveRecord.result");
    expect(source).toContain("completedSourceProvenance");
    expect(source).toContain("publishPackageArtifacts");
    expect(source).toContain("out: candidateReleaseRoot");
    expect(
      source.indexOf(
        "assertUnchangedReleaseProvenance(completedSourceProvenance",
      ),
    ).toBeLessThan(source.indexOf("await publishPackageArtifacts("));
    expect(source).toContain("assertReleaseLeafBootstrap");
    expect(source).toContain('provenance.channel !== "release"');
    expect(source).not.toContain('"--lockfile=false"');
    expect(source).not.toContain("asar: false");
  });

  it("removes tests, caches and source maps while preserving runtime files", () => {
    const ignored = (filePath: string) =>
      productionPackageIgnorePatterns.some((pattern) => pattern.test(filePath));

    expect(ignored("/stage/node_modules/zod/src/v4/tests/index.test.js")).toBe(
      true,
    );
    expect(ignored("/stage/node_modules/node-osc/dist/index.d.ts.map")).toBe(
      true,
    );
    expect(ignored("/stage/worker/vj_engine/__pycache__/main.pyc")).toBe(true);
    expect(ignored("/stage/electron/eventSetEndToEndFixture.js")).toBe(true);
    expect(ignored("/stage/electron/foo.tests.ts")).toBe(true);
    expect(ignored("/stage/electron/foo.fixture.ts")).toBe(true);
    expect(ignored("/stage/electron/fooTestHelper.ts")).toBe(true);
    expect(ignored("/stage/dist/browserQaFixture-AbC123.js")).toBe(true);
    expect(ignored("/stage/dist/fooTestHelper.chunk.js")).toBe(true);
    expect(ignored("/stage/dist-electron/main.js")).toBe(false);
    expect(ignored("/stage/node_modules/ws/index.js")).toBe(false);
  });

  it("keeps only the six Electron-main runtime dependency roots", () => {
    const packageJson = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8"),
    );

    expect(Object.keys(packageJson.dependencies).sort()).toEqual([
      "fast-xml-parser",
      "node-osc",
      "traktor-connect",
      "virtualdj-connect",
      "ws",
      "zod",
    ]);
  });

  it("routes package workflows through the early guarded release entry", () => {
    const packageJson = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8"),
    );

    expect(packageJson.scripts["package:mac"]).toBe(
      "node scripts/release-entry.mjs package",
    );
    expect(packageJson.scripts["release:notarized:mac"]).toBe(
      "node scripts/release-entry.mjs notarized",
    );
    expect(packageJson.scripts["notarize:mac"]).toBe(
      "node scripts/release-entry.mjs notarize",
    );
    expect(packageJson.scripts["smoke:release"]).toBe(
      "node scripts/release-entry.mjs smoke",
    );
  });

  it("keeps release Node children on process.execPath", () => {
    for (const file of [
      "package-and-smoke-release.mjs",
      "package-smoke-notarize-install-macos.mjs",
      "package-macos.mjs",
      "notarize-macos.mjs",
    ]) {
      const source = fs.readFileSync(path.resolve(__dirname, file), "utf8");
      expect(source, file).not.toMatch(/\b(?:run|inherit)\(\s*["']node["']/u);
    }
  });
});
