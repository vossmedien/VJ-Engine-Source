import { extractFile, listPackage } from "@electron/asar";
import fs from "node:fs/promises";
import { load as parseYaml } from "js-yaml";
import path from "node:path";
import { fileURLToPath } from "node:url";
import semver from "semver";
import {
  isForbiddenRuntimeEntry,
  productionPackageIgnorePatterns,
} from "./package-runtime-policy.mjs";
import { root } from "./run-command.mjs";
import {
  assertLockedDependency,
  assertPnpmLockfile,
  compareDependencyEdges,
  compareDependencyRequests,
  dependencyTarget,
  sameRequest,
} from "./package-inventory-lock.mjs";

export { productionPackageIgnorePatterns };

const defaultAppPath = path.join(
  root,
  "outputs",
  "release",
  "VJ Engine-darwin-arm64",
  "VJ Engine.app",
);

export async function verifyPackagedAppInventory(appPath) {
  const resourcesPath = path.join(appPath, "Contents", "Resources");
  const asarPath = path.join(resourcesPath, "app.asar");
  const unpackedRoot = path.join(resourcesPath, "app.asar.unpacked");
  const asarEntries = listPackage(asarPath, { isPack: false }).map(normalize);
  const resourceEntries = await walkResourceEntries(resourcesPath);
  const unpackedEntries = (await walkFiles(unpackedRoot)).map((entry) =>
    normalize(path.relative(unpackedRoot, entry)),
  );
  const forbiddenAsarEntries = asarEntries.filter(isForbiddenRuntimeEntry);
  const forbiddenUnpackedEntries = unpackedEntries.filter(
    isForbiddenRuntimeEntry,
  );

  assertNoEntries("ASAR", forbiddenAsarEntries);
  assertNoEntries("unpacked runtime", forbiddenUnpackedEntries);
  assertResourceLayout(resourceEntries);
  assertAsarLayout(asarEntries);
  assertIncludes(asarEntries, "/dist/index.html", "renderer entry");
  assertIncludes(asarEntries, "/dist-electron/main.js", "Electron entry");
  assertIncludes(asarEntries, "/pnpm-lock.yaml", "production lockfile");
  assertIncludes(asarEntries, "/LICENSE", "GPL license text");
  assertIncludes(unpackedEntries, "scripts/run-python.sh", "worker launcher");
  assertIncludes(
    unpackedEntries,
    "worker/vj_engine/__main__.py",
    "worker module",
  );

  const requiredResources = [
    "build-provenance.json",
    "bridges/README.md",
    "bridges/ableton/VJTrackBridge.js",
    "bridges/ableton/VJTrackBridge.maxpat",
    "vj-native-output-helper",
    "vj-shazamkit-helper",
    "vj-system-audio-helper",
  ];
  for (const resource of requiredResources) {
    await assertFile(path.join(resourcesPath, resource));
  }
  await assertIconResource(resourcesPath);
  const packagedManifest = readAsarJson(asarPath, "package.json");
  const packagedLockfile = readAsarYaml(asarPath, "pnpm-lock.yaml");
  const dependencyManifests = new Map(
    asarEntries
      .map(packagedDependencyManifest)
      .filter(Boolean)
      .map(({ manifestPath, packagePath }) => [
        packagePath,
        {
          manifest: readAsarJson(asarPath, manifestPath),
          manifestPath,
          packagePath,
        },
      ]),
  );
  const { dependencyEdges, missingOptionalDependencies, runtimeDependencies } =
    validateReachableDependencies(
      packagedManifest,
      dependencyManifests,
      packagedLockfile,
    );
  assertRuntimeDependencyLicenses(asarEntries, dependencyManifests);
  const allPackagedDependencies = [...dependencyManifests.values()]
    .map(({ manifest, manifestPath, packagePath }) => {
      assertPackagedDependencyManifest(manifest, manifestPath);
      return {
        name: manifest.name,
        packagePath,
        version: manifest.version,
      };
    })
    .sort((left, right) => left.packagePath.localeCompare(right.packagePath));
  const reachablePackagePaths = new Set(
    runtimeDependencies.map(({ packagePath }) => packagePath),
  );
  const unreachableDependencies = allPackagedDependencies.filter(
    ({ packagePath }) => !reachablePackagePaths.has(packagePath),
  );
  if (unreachableDependencies.length) {
    throw new Error(
      `Unexpected unreachable packaged runtime dependencies: ${unreachableDependencies
        .map(
          ({ name, packagePath, version }) =>
            `${name}@${version} (${packagePath})`,
        )
        .join(", ")}`,
    );
  }

  const report = {
    allPackagedDependencies,
    appPath,
    asarEntries: asarEntries.length,
    dependencyEdges,
    forbiddenEntries: 0,
    missingOptionalDependencies,
    ok: true,
    resourceEntries: resourceEntries.length,
    runtimeDependencies,
    unreachableDependencies,
    unpackedEntries: unpackedEntries.length,
  };
  return report;
}

function validateReachableDependencies(
  rootManifest,
  dependencyManifests,
  lockfile,
) {
  assertPnpmLockfile(lockfile);
  const queue = dependencyRequests(rootManifest, "", true);
  const dependencyEdges = [];
  const missingOptionalDependencies = [];
  const reachable = new Map();
  const expanded = new Set();

  while (queue.length) {
    const request = queue.shift();
    const resolved = resolvePackagedDependency(
      dependencyManifests,
      request.fromPackagePath,
      request.name,
    );

    if (!resolved) {
      const missing = {
        name: request.name,
        requestedBy: request.requestedBy,
        specifier: request.specifier,
      };
      if (request.optional) {
        if (
          !missingOptionalDependencies.some((entry) =>
            sameRequest(entry, missing),
          )
        ) {
          missingOptionalDependencies.push(missing);
        }
        continue;
      }
      throw new Error(
        `Packaged runtime dependency is missing: ${request.name} required by ${request.requestedBy}`,
      );
    }

    const { manifest, manifestPath, packagePath } = resolved;
    assertDependencyManifest(manifest, manifestPath, request);
    const lockResolution = assertLockedDependency(
      lockfile,
      dependencyManifests,
      request,
      manifest,
    );
    dependencyEdges.push({
      lockReference: lockResolution.reference,
      name: request.name,
      optional: request.optional,
      packagePath,
      requestedBy: request.requestedBy,
      specifier: request.specifier,
    });

    const existing = reachable.get(packagePath);
    reachable.set(packagePath, {
      direct: Boolean(existing?.direct || request.direct),
      name: manifest.name,
      packagePath,
      required: Boolean(existing?.required || !request.optional),
      version: manifest.version,
    });

    if (expanded.has(packagePath)) continue;
    expanded.add(packagePath);
    queue.push(...dependencyRequests(manifest, packagePath, false));
  }

  return {
    dependencyEdges: dependencyEdges.sort(compareDependencyEdges),
    missingOptionalDependencies: missingOptionalDependencies.sort(
      compareDependencyRequests,
    ),
    runtimeDependencies: [...reachable.values()].sort((left, right) =>
      left.packagePath.localeCompare(right.packagePath),
    ),
  };
}

function assertRuntimeDependencyLicenses(entries, dependencyManifests) {
  const normalizedEntries = new Set(entries.map((entry) => normalize(entry)));
  const missing = [...dependencyManifests.values()]
    .filter(({ packagePath }) => {
      const prefix = `/${packagePath}/`;
      return !["license", "copying", "notice"].some((name) =>
        [...normalizedEntries].some((entry) =>
          entry.startsWith(prefix) &&
          entry.slice(prefix.length).toLowerCase().startsWith(name),
        ),
      );
    })
    .map(({ manifest }) => manifest.name)
    .sort();
  if (missing.length) {
    throw new Error(
      `Packaged runtime dependencies are missing license texts: ${missing.join(", ")}`,
    );
  }
}

function dependencyRequests(manifest, fromPackagePath, direct) {
  const requestedBy = fromPackagePath || "<root>";
  const optionalDependencies = manifest.optionalDependencies ?? {};
  const dependencies = manifest.dependencies ?? {};
  const requiredPeers = requiredPeerDependencies(manifest);
  for (const name of [
    ...Object.keys(optionalDependencies),
    ...Object.keys(dependencies),
  ]) {
    delete requiredPeers[name];
  }

  return [
    ...Object.entries(dependencies)
      .filter(([name]) => !Object.hasOwn(optionalDependencies, name))
      .map(([name, specifier]) => ({
        direct,
        fromPackagePath,
        kind: "dependency",
        name,
        optional: false,
        requestedBy,
        specifier: assertDependencySpecifier(specifier, name, requestedBy),
      })),
    ...Object.entries(requiredPeers).map(([name, specifier]) => ({
      direct,
      fromPackagePath,
      kind: "peerDependency",
      name,
      optional: false,
      requestedBy,
      specifier: assertDependencySpecifier(specifier, name, requestedBy),
    })),
    ...Object.entries(optionalDependencies).map(([name, specifier]) => ({
      direct,
      fromPackagePath,
      kind: "optionalDependency",
      name,
      optional: true,
      requestedBy,
      specifier: assertDependencySpecifier(specifier, name, requestedBy),
    })),
    ...optionalPeerDependencies(manifest)
      .filter(
        ([name]) =>
          !Object.hasOwn(optionalDependencies, name) &&
          !Object.hasOwn(dependencies, name),
      )
      .map(([name, specifier]) => ({
        direct,
        fromPackagePath,
        kind: "peerDependency",
        name,
        optional: true,
        requestedBy,
        specifier: assertDependencySpecifier(specifier, name, requestedBy),
      })),
  ].sort(compareDependencyRequests);
}

function assertDependencySpecifier(specifier, name, requestedBy) {
  if (typeof specifier !== "string" || !specifier.trim()) {
    throw new Error(
      `Packaged runtime dependency has invalid specifier: ${name} required by ${requestedBy}`,
    );
  }
  return specifier.trim();
}

function requiredPeerDependencies(manifest) {
  return Object.fromEntries(
    Object.entries(manifest.peerDependencies ?? {}).filter(
      ([name]) => manifest.peerDependenciesMeta?.[name]?.optional !== true,
    ),
  );
}

function optionalPeerDependencies(manifest) {
  return Object.entries(manifest.peerDependencies ?? {}).filter(
    ([name]) => manifest.peerDependenciesMeta?.[name]?.optional === true,
  );
}

function resolvePackagedDependency(manifests, fromPackagePath, name) {
  let currentPath = fromPackagePath;
  while (true) {
    if (path.posix.basename(currentPath) !== "node_modules") {
      const candidate = path.posix.join(currentPath, "node_modules", name);
      const resolved = manifests.get(candidate);
      if (resolved) return resolved;
    }
    if (!currentPath) return null;
    const parentPath = path.posix.dirname(currentPath);
    currentPath = parentPath === "." ? "" : parentPath;
  }
}

function assertDependencyManifest(manifest, manifestPath, request) {
  assertPackagedDependencyManifest(manifest, manifestPath);
  const target = dependencyTarget(request.name, request.specifier);
  if (manifest.name !== target.name) {
    throw new Error(
      `Packaged runtime dependency has unexpected identity: ${manifestPath} declares ${manifest.name}, expected ${target.name}`,
    );
  }
  if (!semver.valid(manifest.version)) {
    throw new Error(
      `Packaged runtime dependency has invalid SemVer version: ${manifestPath} declares ${manifest.version}`,
    );
  }
  if (
    target.range &&
    !semver.satisfies(manifest.version, target.range, {
      includePrerelease: true,
    })
  ) {
    throw new Error(
      `Packaged runtime dependency version does not satisfy its specifier: ${manifestPath} declares ${manifest.version}, requested ${request.specifier} by ${request.requestedBy}`,
    );
  }
}

function assertPackagedDependencyManifest(manifest, manifestPath) {
  if (
    typeof manifest.name !== "string" ||
    !manifest.name.trim() ||
    typeof manifest.version !== "string" ||
    !manifest.version.trim() ||
    !semver.valid(manifest.version)
  ) {
    throw new Error(`Packaged runtime dependency is invalid: ${manifestPath}`);
  }
}

function readAsarJson(asarPath, entryPath) {
  try {
    return JSON.parse(extractFile(asarPath, entryPath).toString("utf8"));
  } catch (error) {
    throw new Error(`Packaged ASAR JSON is missing or invalid: ${entryPath}`, {
      cause: error,
    });
  }
}

function readAsarYaml(asarPath, entryPath) {
  try {
    const parsed = parseYaml(extractFile(asarPath, entryPath).toString("utf8"));
    if (!parsed || typeof parsed !== "object") {
      throw new Error("YAML root is not an object");
    }
    return parsed;
  } catch (error) {
    throw new Error(`Packaged ASAR YAML is missing or invalid: ${entryPath}`, {
      cause: error,
    });
  }
}

function packagedDependencyManifest(entry) {
  const normalized = entry.replace(/^\//u, "");
  const segments = normalized.split("/");
  if (segments.at(-1) !== "package.json") return null;

  const nodeModulesIndex = segments.lastIndexOf("node_modules");
  if (nodeModulesIndex < 0) return null;
  const packageNameSegments = segments.slice(nodeModulesIndex + 1, -1);
  if (
    !packageNameSegments.length ||
    (packageNameSegments.length === 2 &&
      !packageNameSegments[0].startsWith("@")) ||
    packageNameSegments.length > 2
  ) {
    return null;
  }

  return {
    manifestPath: normalized,
    packagePath: segments.slice(0, -1).join("/"),
  };
}

function assertAsarLayout(entries) {
  const allowedRoots = new Set([
    "dist",
    "dist-electron",
    "node_modules",
    "package.json",
    "pnpm-lock.yaml",
    "LICENSE",
    "scripts",
    "worker",
  ]);
  const unexpected = entries.filter((entry) => {
    const rootEntry = entry.replace(/^\//u, "").split("/")[0];
    return rootEntry && !allowedRoots.has(rootEntry);
  });
  if (unexpected.length) {
    throw new Error(
      `Unexpected top-level ASAR entries in production package: ${unexpected.join(", ")}`,
    );
  }
}

function assertResourceLayout(entries) {
  const symbolicLinks = entries.filter(({ type }) => type === "symlink");
  if (symbolicLinks.length) {
    throw new Error(
      `Symbolic links are forbidden in production Contents/Resources: ${symbolicLinks
        .map(({ relativePath }) => relativePath)
        .join(", ")}`,
    );
  }
  const ownRoots = new Set([
    "app.asar",
    "app.asar.unpacked",
    "bridges",
    "build-provenance.json",
    "vj-native-output-helper",
    "vj-shazamkit-helper",
    "vj-system-audio-helper",
  ]);
  const unexpectedTopLevel = entries.filter(({ relativePath }) => {
    const topLevel = relativePath.split("/")[0];
    return (
      !ownRoots.has(topLevel) &&
      topLevel !== "electron.icns" &&
      topLevel !== "VJEngine.icns" &&
      !/^[A-Za-z0-9_-]+\.lproj$/u.test(topLevel)
    );
  });
  if (unexpectedTopLevel.length) {
    throw new Error(
      `Unexpected Contents/Resources entries in production package: ${unexpectedTopLevel
        .map(({ relativePath }) => relativePath)
        .join(", ")}`,
    );
  }

  const ownedEntries = entries.filter(({ relativePath }) =>
    ownRoots.has(relativePath.split("/")[0]),
  );
  assertNoEntries(
    "Contents/Resources",
    ownedEntries
      .map(({ relativePath }) => relativePath)
      .filter(isForbiddenRuntimeEntry),
  );

  const allowedBridgeEntries = new Set([
    "bridges",
    "bridges/README.md",
    "bridges/ableton",
    "bridges/ableton/VJTrackBridge.js",
    "bridges/ableton/VJTrackBridge.maxpat",
  ]);
  const unexpectedBridgeEntries = ownedEntries.filter(
    ({ relativePath }) =>
      relativePath.startsWith("bridges/") &&
      !allowedBridgeEntries.has(relativePath),
  );
  if (unexpectedBridgeEntries.length) {
    throw new Error(
      `Unexpected bridge resource in production package: ${unexpectedBridgeEntries
        .map(({ relativePath }) => relativePath)
        .join(", ")}`,
    );
  }

  const allowedUnpackedRoots = new Set(["node_modules", "scripts", "worker"]);
  const unexpectedUnpackedEntries = ownedEntries.filter(({ relativePath }) => {
    if (!relativePath.startsWith("app.asar.unpacked/")) return false;
    const unpackedRoot = relativePath.split("/")[1];
    return unpackedRoot && !allowedUnpackedRoots.has(unpackedRoot);
  });
  if (unexpectedUnpackedEntries.length) {
    throw new Error(
      `Unexpected unpacked production resource: ${unexpectedUnpackedEntries
        .map(({ relativePath }) => relativePath)
        .join(", ")}`,
    );
  }
}

async function assertIconResource(resourcesPath) {
  const iconPath = path.join(resourcesPath, "VJEngine.icns");
  await assertFile(iconPath);
}

function assertNoEntries(label, entries) {
  if (!entries.length) return;
  throw new Error(
    `Forbidden ${label} entries in production package: ${entries.join(", ")}`,
  );
}

function assertIncludes(entries, expected, label) {
  if (entries.includes(expected)) return;
  throw new Error(`Packaged ${label} is missing: ${expected}`);
}

async function assertFile(filePath) {
  const stats = await fs.lstat(filePath).catch(() => null);
  if (!stats?.isFile() || stats.isSymbolicLink()) {
    throw new Error(`Packaged runtime resource is missing: ${filePath}`);
  }
}

async function walkFiles(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await walkFiles(entryPath)));
    else if (entry.isFile() || entry.isSymbolicLink()) files.push(entryPath);
  }
  return files;
}

async function walkResourceEntries(directory, rootDirectory = directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    const relativePath = normalize(path.relative(rootDirectory, entryPath));
    result.push({
      relativePath,
      type: entry.isDirectory()
        ? "directory"
        : entry.isFile()
          ? "file"
          : "symlink",
    });
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      result.push(...(await walkResourceEntries(entryPath, rootDirectory)));
    }
  }
  return result;
}

function normalize(entry) {
  return entry.replaceAll(path.sep, "/");
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const appPath = path.resolve(process.argv[2] ?? defaultAppPath);
  console.log(
    JSON.stringify(await verifyPackagedAppInventory(appPath), null, 2),
  );
}
