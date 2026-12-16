import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readBuildProvenance } from "./buildProvenance";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots) fs.rmSync(root, { force: true, recursive: true });
  roots.length = 0;
});

describe("readBuildProvenance", () => {
  it("reads the signed resource JSON", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-provenance-"));
    roots.push(root);
    fs.writeFileSync(
      path.join(root, "build-provenance.json"),
      JSON.stringify({
        buildId: "1.0.0-abc-release",
        builtAt: "2026-08-25T12:00:00.000Z",
        channel: "release",
        commitSha: "abcdef",
        dirty: false,
        product: "vj-engine",
        schemaVersion: 1,
        version: "1.0.0",
      }),
    );

    expect(
      readBuildProvenance({ appVersion: "1.0.0", resourcesPath: root }),
    ).toMatchObject({ buildId: "1.0.0-abc-release", dirty: false });
  });

  it("returns an explicit unknown development fallback", () => {
    expect(
      readBuildProvenance({
        appVersion: "0.1.0",
        configuredPath: "/missing/build-provenance.json",
      }),
    ).toMatchObject({
      buildId: "0.1.0-unknown-development",
      builtAt: null,
      commitSha: "unknown",
      dirty: true,
    });
  });

  it("ignores configured provenance overrides in a packaged app", () => {
    const resourcesRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-provenance-resources-"),
    );
    const configuredRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-provenance-configured-"),
    );
    roots.push(resourcesRoot, configuredRoot);
    const signedProvenance = {
      buildId: "1.0.0-signed-release",
      builtAt: "2026-08-25T12:00:00.000Z",
      channel: "release",
      commitSha: "signed-commit",
      dirty: false,
      product: "vj-engine",
      schemaVersion: 1,
      version: "1.0.0",
    };
    fs.writeFileSync(
      path.join(resourcesRoot, "build-provenance.json"),
      JSON.stringify(signedProvenance),
    );
    const configuredPath = path.join(configuredRoot, "build-provenance.json");
    fs.writeFileSync(
      configuredPath,
      JSON.stringify({ ...signedProvenance, commitSha: "forged-commit" }),
    );

    expect(
      readBuildProvenance({
        appVersion: "1.0.0",
        configuredPath,
        isPackaged: true,
        resourcesPath: resourcesRoot,
      }),
    ).toMatchObject({
      buildId: "1.0.0-signed-release",
      commitSha: "signed-commit",
    });
  });
});
