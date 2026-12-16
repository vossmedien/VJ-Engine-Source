import { createPackage } from "@electron/asar";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { verifyPackagedAppInventory } from "./package-inventory.mjs";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => fs.rm(root, { force: true, recursive: true })),
  );
});

describe("packaged app inventory", () => {
  it("records the complete reachable direct, hoisted, nested and scoped dependency graph", async () => {
    const appPath = await createFixture({
      packages: {
        "node_modules/@scope/direct": {
          name: "@scope/direct",
          version: "4.0.0",
        },
        "node_modules/@scope/transitive": {
          name: "@scope/transitive",
          version: "5.0.0",
        },
        "node_modules/direct-a": {
          dependencies: {
            "@scope/transitive": "5.0.0",
            "nested-c": "3.0.0",
            "transitive-b": "2.0.0",
          },
          name: "direct-a",
          version: "1.0.0",
        },
        "node_modules/direct-a/node_modules/nested-c": {
          name: "nested-c",
          version: "3.0.0",
        },
        "node_modules/transitive-b": {
          name: "transitive-b",
          version: "2.0.0",
        },
      },
      rootManifest: {
        dependencies: {
          "@scope/direct": "4.0.0",
          "direct-a": "1.0.0",
        },
        name: "inventory-fixture",
        version: "1.0.0",
      },
    });

    const report = await verifyPackagedAppInventory(appPath);

    expect(report.runtimeDependencies).toEqual([
      {
        direct: true,
        name: "@scope/direct",
        packagePath: "node_modules/@scope/direct",
        required: true,
        version: "4.0.0",
      },
      {
        direct: false,
        name: "@scope/transitive",
        packagePath: "node_modules/@scope/transitive",
        required: true,
        version: "5.0.0",
      },
      {
        direct: true,
        name: "direct-a",
        packagePath: "node_modules/direct-a",
        required: true,
        version: "1.0.0",
      },
      {
        direct: false,
        name: "nested-c",
        packagePath: "node_modules/direct-a/node_modules/nested-c",
        required: true,
        version: "3.0.0",
      },
      {
        direct: false,
        name: "transitive-b",
        packagePath: "node_modules/transitive-b",
        required: true,
        version: "2.0.0",
      },
    ]);
    expect(report.allPackagedDependencies).toHaveLength(5);
    expect(report.unreachableDependencies).toEqual([]);
    expect(report.dependencyEdges).toHaveLength(5);
    expect(report.missingOptionalDependencies).toEqual([]);
  }, 30_000);

  it("fails closed when an unreferenced package is present in the ASAR", async () => {
    const appPath = await createFixture({
      packages: {
        "node_modules/direct-a": {
          name: "direct-a",
          version: "1.0.0",
        },
        "node_modules/orphan": { name: "orphan", version: "99.0.0" },
      },
      rootManifest: {
        dependencies: { "direct-a": "1.0.0" },
        name: "inventory-fixture",
        version: "1.0.0",
      },
    });

    await expect(verifyPackagedAppInventory(appPath)).rejects.toThrow(
      "Unexpected unreachable packaged runtime dependencies: orphan@99.0.0",
    );
  }, 30_000);

  it("fails when a required transitive dependency cannot be resolved", async () => {
    const appPath = await createFixture({
      packages: {
        "node_modules/direct-a": {
          dependencies: { "missing-required": "2.0.0" },
          name: "direct-a",
          version: "1.0.0",
        },
      },
      rootManifest: {
        dependencies: { "direct-a": "1.0.0" },
        name: "inventory-fixture",
        version: "1.0.0",
      },
    });

    await expect(verifyPackagedAppInventory(appPath)).rejects.toThrow(
      "Packaged runtime dependency is missing: missing-required required by node_modules/direct-a",
    );
  }, 30_000);

  it("reports missing optional dependencies without failing the inventory", async () => {
    const appPath = await createFixture({
      packages: {
        "node_modules/direct-a": {
          name: "direct-a",
          optionalDependencies: { "optional-addon": "2.0.0" },
          peerDependencies: { "optional-peer": "3.0.0" },
          peerDependenciesMeta: { "optional-peer": { optional: true } },
          version: "1.0.0",
        },
      },
      rootManifest: {
        dependencies: { "direct-a": "1.0.0" },
        name: "inventory-fixture",
        optionalDependencies: { "optional-root": "4.0.0" },
        version: "1.0.0",
      },
    });

    const report = await verifyPackagedAppInventory(appPath);

    expect(report.runtimeDependencies).toEqual([
      {
        direct: true,
        name: "direct-a",
        packagePath: "node_modules/direct-a",
        required: true,
        version: "1.0.0",
      },
    ]);
    expect(report.missingOptionalDependencies).toEqual([
      {
        name: "optional-root",
        requestedBy: "<root>",
        specifier: "4.0.0",
      },
      {
        name: "optional-addon",
        requestedBy: "node_modules/direct-a",
        specifier: "2.0.0",
      },
      {
        name: "optional-peer",
        requestedBy: "node_modules/direct-a",
        specifier: "3.0.0",
      },
    ]);
  }, 30_000);

  it("rejects an EndToEndFixture compiled into the production ASAR", async () => {
    const appPath = await createFixture({
      files: { "dist-electron/eventSetEndToEndFixture.js": "fixture" },
      packages: {},
      rootManifest: {
        name: "inventory-fixture",
        version: "1.0.0",
      },
    });

    await expect(verifyPackagedAppInventory(appPath)).rejects.toThrow(
      "eventSetEndToEndFixture.js",
    );
  }, 30_000);

  it.each(["foo.tests.js", "foo.fixture.js", "fooTestHelper.js"])(
    "rejects leaked runtime fixture %s",
    async (fileName) => {
      const appPath = await createFixture({
        files: { [`dist-electron/${fileName}`]: "fixture" },
        packages: {},
        rootManifest: {
          name: "inventory-fixture",
          version: "1.0.0",
        },
      });

      await expect(verifyPackagedAppInventory(appPath)).rejects.toThrow(
        fileName,
      );
    },
    30_000,
  );

  it("checks every resolved version against its manifest specifier and lock reference", async () => {
    const incompatibleSpecifier = await createFixture({
      packages: {
        "node_modules/direct-a": { name: "direct-a", version: "1.0.0" },
      },
      rootManifest: {
        dependencies: { "direct-a": "^2.0.0" },
        name: "inventory-fixture",
        version: "1.0.0",
      },
    });
    await expect(
      verifyPackagedAppInventory(incompatibleSpecifier),
    ).rejects.toThrow("does not satisfy its specifier");

    const lockMismatch = await createFixture({
      lockfile: {
        importers: {
          ".": {
            dependencies: {
              "direct-a": { specifier: "^1.0.0", version: "1.9.0" },
            },
          },
        },
        lockfileVersion: "9.0",
        packages: {},
        snapshots: { "direct-a@1.0.0": {} },
      },
      packages: {
        "node_modules/direct-a": { name: "direct-a", version: "1.0.0" },
      },
      rootManifest: {
        dependencies: { "direct-a": "^1.0.0" },
        name: "inventory-fixture",
        version: "1.0.0",
      },
    });
    await expect(verifyPackagedAppInventory(lockMismatch)).rejects.toThrow(
      "lock version 1.9.0 does not match 1.0.0",
    );
  }, 30_000);

  it("validates npm aliases plus workspace and file lock resolutions", async () => {
    const appPath = await createFixture({
      lockfile: {
        importers: {
          ".": {
            dependencies: {
              alias: {
                specifier: "npm:real-package@^1.0.0",
                version: "real-package@1.4.0",
              },
              "file-package": {
                specifier: "file:../file-package.tgz",
                version: "file:../file-package.tgz",
              },
              "workspace-package": {
                specifier: "workspace:^1.0.0",
                version: "link:packages/workspace-package",
              },
            },
          },
        },
        lockfileVersion: "9.0",
        packages: {
          "file-package@file:../file-package.tgz": {
            name: "file-package",
            version: "2.3.4",
          },
        },
        snapshots: {
          "file-package@file:../file-package.tgz": {},
          "real-package@1.4.0": {},
          "workspace-package@1.2.0": {},
        },
      },
      packages: {
        "node_modules/alias": { name: "real-package", version: "1.4.0" },
        "node_modules/file-package": {
          name: "file-package",
          version: "2.3.4",
        },
        "node_modules/workspace-package": {
          name: "workspace-package",
          version: "1.2.0",
        },
      },
      rootManifest: {
        dependencies: {
          alias: "npm:real-package@^1.0.0",
          "file-package": "file:../file-package.tgz",
          "workspace-package": "workspace:^1.0.0",
        },
        name: "inventory-fixture",
        version: "1.0.0",
      },
    });

    await expect(verifyPackagedAppInventory(appPath)).resolves.toMatchObject({
      ok: true,
      runtimeDependencies: expect.arrayContaining([
        expect.objectContaining({ name: "real-package", version: "1.4.0" }),
        expect.objectContaining({ name: "file-package", version: "2.3.4" }),
        expect.objectContaining({
          name: "workspace-package",
          version: "1.2.0",
        }),
      ]),
    });
  }, 30_000);

  it("rejects non-string dependency specifiers without a Number/SemVer crash", async () => {
    const appPath = await createFixture({
      packages: {
        "node_modules/direct-a": { name: "direct-a", version: "1.0.0" },
      },
      rootManifest: {
        dependencies: { "direct-a": 1 },
        name: "inventory-fixture",
        version: "1.0.0",
      },
    });
    await expect(verifyPackagedAppInventory(appPath)).rejects.toThrow(
      "invalid specifier: direct-a required by <root>",
    );
  }, 30_000);

  it("recursively denies unexpected and test-like extra resources", async () => {
    const leakedFixture = await createFixture({
      extraResources: {
        "bridges/ableton/demo.fixture.js": "fixture",
      },
      packages: {},
      rootManifest: { name: "inventory-fixture", version: "1.0.0" },
    });
    await expect(verifyPackagedAppInventory(leakedFixture)).rejects.toThrow(
      "demo.fixture.js",
    );

    const unexpected = await createFixture({
      extraResources: { "surprise.txt": "unexpected" },
      packages: {},
      rootManifest: { name: "inventory-fixture", version: "1.0.0" },
    });
    await expect(verifyPackagedAppInventory(unexpected)).rejects.toThrow(
      "Unexpected Contents/Resources",
    );
  }, 30_000);

  it("rejects symlinks even when they use an allowed resource name", async () => {
    const appPath = await createFixture({
      packages: {},
      rootManifest: { name: "inventory-fixture", version: "1.0.0" },
    });
    const resourcePath = path.join(
      appPath,
      "Contents",
      "Resources",
      "bridges",
      "ableton",
      "VJTrackBridge.js",
    );
    const externalPath = path.join(path.dirname(appPath), "external.js");
    await fs.writeFile(externalPath, "external");
    await fs.rm(resourcePath);
    await fs.symlink(externalPath, resourcePath);

    await expect(verifyPackagedAppInventory(appPath)).rejects.toThrow(
      "Symbolic links are forbidden",
    );
  }, 30_000);
});

async function createFixture({
  files = {},
  extraResources = {},
  lockfile,
  packages,
  rootManifest,
}: {
  files?: Record<string, string>;
  extraResources?: Record<string, string>;
  lockfile?: Record<string, unknown>;
  packages: Record<string, Record<string, unknown>>;
  rootManifest: Record<string, unknown>;
}): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vj-inventory-test-"));
  roots.push(root);
  const sourceRoot = path.join(root, "source");
  const appPath = path.join(root, "VJ Engine.app");
  const resourcesPath = path.join(appPath, "Contents", "Resources");
  const unpackedRoot = path.join(resourcesPath, "app.asar.unpacked");

  await writeJson(path.join(sourceRoot, "package.json"), rootManifest);
  await fs.writeFile(
    path.join(sourceRoot, "pnpm-lock.yaml"),
    JSON.stringify(lockfile ?? fixtureLockfile(rootManifest, packages)),
  );
  await fs.writeFile(path.join(sourceRoot, "LICENSE"), "GPL-3.0-or-later");
  for (const [packagePath, manifest] of Object.entries(packages)) {
    await writeJson(
      path.join(sourceRoot, packagePath, "package.json"),
      manifest,
    );
    await fs.writeFile(path.join(sourceRoot, packagePath, "LICENSE"), "license");
  }
  await fs.mkdir(path.join(sourceRoot, "dist"), { recursive: true });
  await fs.mkdir(path.join(sourceRoot, "dist-electron"), { recursive: true });
  await fs.writeFile(path.join(sourceRoot, "dist", "index.html"), "app");
  await fs.writeFile(
    path.join(sourceRoot, "dist-electron", "main.js"),
    "export {};",
  );
  for (const [filePath, contents] of Object.entries(files)) {
    const target = path.join(sourceRoot, filePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, contents);
  }
  await fs.mkdir(resourcesPath, { recursive: true });
  await fs.writeFile(path.join(resourcesPath, "VJEngine.icns"), "icon");
  await createPackage(sourceRoot, path.join(resourcesPath, "app.asar"));
  await fs.mkdir(path.join(unpackedRoot, "scripts"), { recursive: true });
  await fs.mkdir(path.join(unpackedRoot, "worker", "vj_engine"), {
    recursive: true,
  });
  await fs.writeFile(path.join(unpackedRoot, "scripts", "run-python.sh"), "");
  await fs.writeFile(
    path.join(unpackedRoot, "worker", "vj_engine", "__main__.py"),
    "",
  );
  for (const resource of [
    "build-provenance.json",
    "vj-native-output-helper",
    "vj-shazamkit-helper",
    "vj-system-audio-helper",
  ]) {
    await fs.writeFile(path.join(resourcesPath, resource), "fixture");
  }
  for (const [resourcePath, contents] of Object.entries({
    "bridges/README.md": "bridge docs",
    "bridges/ableton/VJTrackBridge.js": "bridge",
    "bridges/ableton/VJTrackBridge.maxpat": "bridge patch",
    ...extraResources,
  })) {
    const target = path.join(resourcesPath, resourcePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, contents);
  }
  return appPath;
}

function fixtureLockfile(
  rootManifest: Record<string, unknown>,
  packages: Record<string, Record<string, unknown>>,
): Record<string, unknown> {
  const importer: Record<string, Record<string, unknown>> = {};
  for (const section of ["dependencies", "optionalDependencies"] as const) {
    const requests = (rootManifest[section] ?? {}) as Record<string, unknown>;
    if (!Object.keys(requests).length) continue;
    importer[section] = Object.fromEntries(
      Object.entries(requests).map(([name, specifier]) => {
        const resolved = resolveFixturePackage(packages, "", name);
        return [
          name,
          {
            specifier: String(specifier),
            version: resolved
              ? fixtureLockReference(name, resolved)
              : String(specifier),
          },
        ];
      }),
    );
  }

  const snapshots: Record<string, Record<string, unknown>> = {};
  for (const [packagePath, manifest] of Object.entries(packages)) {
    const name = String(manifest.name);
    const version = String(manifest.version);
    const snapshot: Record<string, unknown> = {};
    for (const section of ["dependencies", "optionalDependencies"] as const) {
      const requests = (manifest[section] ?? {}) as Record<string, unknown>;
      if (!Object.keys(requests).length) continue;
      snapshot[section] = Object.fromEntries(
        Object.entries(requests)
          .map(([dependencyName, specifier]) => {
            const resolved = resolveFixturePackage(
              packages,
              packagePath,
              dependencyName,
            );
            return resolved
              ? [dependencyName, fixtureLockReference(dependencyName, resolved)]
              : [dependencyName, String(specifier)];
          })
          .filter(Boolean),
      );
    }
    snapshots[`${name}@${version}`] = snapshot;
  }

  return {
    importers: { ".": importer },
    lockfileVersion: "9.0",
    packages: {},
    snapshots,
  };
}

function resolveFixturePackage(
  packages: Record<string, Record<string, unknown>>,
  fromPackagePath: string,
  name: string,
): Record<string, unknown> | null {
  let currentPath = fromPackagePath;
  while (true) {
    if (path.posix.basename(currentPath) !== "node_modules") {
      const candidate = path.posix.join(currentPath, "node_modules", name);
      if (packages[candidate]) return packages[candidate];
    }
    if (!currentPath) return null;
    const parentPath = path.posix.dirname(currentPath);
    currentPath = parentPath === "." ? "" : parentPath;
  }
}

function fixtureLockReference(
  requestedName: string,
  manifest: Record<string, unknown>,
): string {
  const actualName = String(manifest.name);
  const version = String(manifest.version);
  return actualName === requestedName ? version : `${actualName}@${version}`;
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(value));
}
