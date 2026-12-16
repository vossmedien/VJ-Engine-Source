import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { verifyMacBundleIdentity } from "./macos-bundle-identity.mjs";
import { resolveMacosPackageMetadata } from "./macos-package-metadata.mjs";
import {
  productionPackageIgnorePatterns,
  verifyPackagedAppInventory,
} from "./package-inventory.mjs";
import {
  createBuildProvenance,
  writeBuildProvenance,
} from "./build-provenance.mjs";
import {
  includePackagedWorkerPath,
  macosSignOptions,
  resolveMacSigningIdentity,
} from "./macos-signing.mjs";
import {
  packagedRuntimeBuildSteps,
  verifyRuntimeBuildOutput,
} from "./package-runtime-build.mjs";
import {
  publishPackageArtifacts,
  writePackageEvidence,
} from "./package-evidence.mjs";
import { materializeRequiredDependencyLicenses } from "./package-third-party-licenses.mjs";
import { assertReleaseLeafBootstrap } from "./release-lock.mjs";
import { root, run, runReleaseNode, runReleasePnpm } from "./run-command.mjs";

const outputRoot = path.join(root, "outputs", "release");
const nativeOutputRoot = path.join(root, "build", "native");
const bridgeResources = path.join(root, "bridges");
const systemAudioHelper = path.join(nativeOutputRoot, "vj-system-audio-helper");
const shazamKitHelper = path.join(nativeOutputRoot, "vj-shazamkit-helper");
const nativeOutputHelper = path.join(
  nativeOutputRoot,
  "vj-native-output-helper",
);
const entitlementsPath = path.join(root, "build", "entitlements.mac.plist");
const releaseBootstrap = await assertReleaseLeafBootstrap({
  environment: process.env,
  lockPath: path.join(root, "outputs", ".release-lock"),
});
const packageJson = JSON.parse(
  await fs.readFile(path.join(root, "package.json"), "utf-8"),
);
const macosPackageMetadata = resolveMacosPackageMetadata();
const { packager } = await import("@electron/packager");
const electronVersion = packageJson.devDependencies.electron.replace(
  /^\D+/,
  "",
);
const archivedEvidence = releaseBootstrap.archiveRecord.result;
const signingIdentity = await resolveMacSigningIdentity();
const buildProvenance = await createBuildProvenance({
  packageJson,
  projectRoot: root,
});
assertReleaseProvenance(buildProvenance);

let appPaths = [];
let completedSourceProvenance;
let candidateReleaseRoot = null;
let stageRoot = null;
let packagerTempRoot = null;
const packageEvidence = [];
const cleanupWarnings = [];
try {
  await fs.mkdir(outputRoot, { recursive: true });
  candidateReleaseRoot = await fs.mkdtemp(
    path.join(root, "outputs", ".package-candidate-"),
  );
  stageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "vj-package-stage-"));
  packagerTempRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "vj-electron-packager-"),
  );
  await fs.mkdir(nativeOutputRoot, { recursive: true });
  for (const step of packagedRuntimeBuildSteps(stageRoot)) {
    await run(step.command, step.args);
  }
  await verifyRuntimeBuildOutput(path.join(stageRoot, "dist-electron"));
  await run("clang", [
    "-fobjc-arc",
    "-fblocks",
    "-Wall",
    "-Wextra",
    "-Werror",
    "-framework",
    "Foundation",
    "-framework",
    "CoreAudio",
    "-o",
    systemAudioHelper,
    path.join(root, "native/core-audio-tap-helper/SystemAudioTapHelper.m"),
  ]);
  await run("codesign", [
    "--force",
    "--timestamp",
    "--options",
    "runtime",
    "--sign",
    signingIdentity,
    systemAudioHelper,
  ]);
  await runReleaseNode(["scripts/build-native-output-helper.mjs"]);
  await run("codesign", [
    "--force",
    "--timestamp",
    "--options",
    "runtime",
    "--sign",
    signingIdentity,
    nativeOutputHelper,
  ]);
  await runReleaseNode(["scripts/build-shazamkit-helper.mjs"], {
    env: { VJ_ENGINE_MAC_SIGN_IDENTITY: signingIdentity },
  });
  await fs.cp(path.join(root, "worker"), path.join(stageRoot, "worker"), {
    filter: includePackagedWorkerPath,
    recursive: true,
  });
  await fs.mkdir(path.join(stageRoot, "scripts"), { recursive: true });
  await fs.copyFile(
    path.join(root, "scripts", "run-python.sh"),
    path.join(stageRoot, "scripts", "run-python.sh"),
  );
  await fs.chmod(path.join(stageRoot, "scripts", "run-python.sh"), 0o755);
  await Promise.all([
    fs.copyFile(
      path.join(root, "package.json"),
      path.join(stageRoot, "package.json"),
    ),
    fs.copyFile(
      path.join(root, "pnpm-lock.yaml"),
      path.join(stageRoot, "pnpm-lock.yaml"),
    ),
    fs.copyFile(path.join(root, "LICENSE"), path.join(stageRoot, "LICENSE")),
  ]);
  await runReleasePnpm(
    [
      "--config.node-linker=hoisted",
      "install",
      "--prod",
      "--ignore-scripts",
      "--frozen-lockfile",
      "--prefer-offline",
    ],
    { cwd: stageRoot },
  );
  await materializeRequiredDependencyLicenses(stageRoot);
  // Keep the full manifest for frozen-lockfile validation. Packager traverses
  // the staged manifest, where only production dependencies were installed.
  const stageManifest = { ...packageJson };
  delete stageManifest.devDependencies;
  delete stageManifest.scripts;
  await fs.writeFile(
    path.join(stageRoot, "package.json"),
    `${JSON.stringify(stageManifest, null, 2)}\n`,
  );
  const finalSourceProvenance = await createBuildProvenance({
    packageJson,
    projectRoot: root,
  });
  assertUnchangedReleaseProvenance(finalSourceProvenance, buildProvenance);

  const candidateAppPaths = await packager({
    dir: stageRoot,
    name: "VJ Engine",
    platform: "darwin",
    arch: "arm64",
    out: candidateReleaseRoot,
    electronVersion,
    overwrite: true,
    prune: true,
    // Electron Packager always ignores lockfiles while copying. Reinsert the
    // verified stage lock before ASAR creation so inventory can attest it.
    afterCopy: [
      async ({ buildPath }) =>
        fs.copyFile(
          path.join(stageRoot, "pnpm-lock.yaml"),
          path.join(buildPath, "pnpm-lock.yaml"),
        ),
    ],
    ignore: productionPackageIgnorePatterns,
    quiet: true,
    tmpdir: packagerTempRoot,
    appBundleId: macosPackageMetadata.appBundleId,
    appCategoryType: "public.app-category.music",
    darwinDarkModeSupport: true,
    executableName: "VJ Engine",
    icon: path.join(root, "assets", "brand", "VJEngine.icns"),
    asar: {
      unpack: "**/{.**,**}/**/*.node",
      unpackDir: "{worker,scripts}",
    },
    extraResource: [
      systemAudioHelper,
      shazamKitHelper,
      nativeOutputHelper,
      bridgeResources,
    ],
    extendInfo: macosPackageMetadata.extendInfo,
    osxSign: macosSignOptions(signingIdentity, entitlementsPath),
  });
  if (candidateAppPaths.length !== 1) {
    throw new Error(
      `Expected exactly one macOS package candidate, received ${candidateAppPaths.length}.`,
    );
  }
  const candidateEvidence = [];
  for (const appDirectory of candidateAppPaths) {
    const appPath = path.join(appDirectory, "VJ Engine.app");
    const finalAppDirectory = path.join(
      outputRoot,
      path.basename(appDirectory),
    );
    const finalAppPath = path.join(finalAppDirectory, "VJ Engine.app");
    await writeBuildProvenance(
      path.join(appPath, "Contents", "Resources", "build-provenance.json"),
      buildProvenance,
    );
    const inventory = await verifyPackagedAppInventory(appPath);
    const publishedInventory = { ...inventory, appPath: finalAppPath };
    for (const libraryPath of await nestedLibraryPaths(appPath)) {
      await run("codesign", [
        "--force",
        "--timestamp",
        "--options",
        "runtime",
        "--sign",
        signingIdentity,
        libraryPath,
      ]);
    }
    await run("codesign", [
      "--deep",
      "--force",
      "--timestamp",
      "--options",
      "runtime",
      "--entitlements",
      entitlementsPath,
      "--sign",
      signingIdentity,
      appPath,
    ]);
    await run("codesign", [
      "--verify",
      "--deep",
      "--strict",
      "--verbose=2",
      appPath,
    ]);
    const bundleIdentity = await verifyMacBundleIdentity({
      appPath,
      expectedBundleId: macosPackageMetadata.appBundleId,
      expectedTeamIdentifier: macosPackageMetadata.teamIdentifier,
      expectedVersion: packageJson.version,
    });
    candidateEvidence.push(
      await writePackageEvidence({
        appPath,
        buildProvenance,
        bundleIdentity,
        inventory: publishedInventory,
        packageJson,
        releaseRoot: candidateReleaseRoot,
        reportedAppPath: finalAppPath,
      }),
    );
  }

  completedSourceProvenance = await createBuildProvenance({
    packageJson,
    projectRoot: root,
  });
  assertUnchangedReleaseProvenance(completedSourceProvenance, buildProvenance);

  const candidateAppDirectory = candidateAppPaths[0];
  const evidence = candidateEvidence[0];
  const finalAppDirectory = path.join(
    outputRoot,
    path.basename(candidateAppDirectory),
  );
  const finalEvidenceDirectory = path.join(
    outputRoot,
    "evidence",
    path.basename(evidence.evidenceRoot),
  );
  const publication = await publishPackageArtifacts({
    candidateAppDirectory,
    candidateEvidenceDirectory: evidence.evidenceRoot,
    finalAppDirectory,
    finalEvidenceDirectory,
  });
  appPaths = [finalAppDirectory];
  packageEvidence.push({
    ...evidence,
    evidenceRoot: finalEvidenceDirectory,
    reportPath: path.join(finalEvidenceDirectory, "package-inventory.json"),
    publicationReceipt: publication.receipt,
    publicationReceiptPath: publication.receiptPath,
  });
} finally {
  const cleanupResults = await Promise.allSettled(
    [stageRoot, packagerTempRoot, candidateReleaseRoot]
      .filter(Boolean)
      .map((temporaryRoot) =>
        fs.rm(temporaryRoot, { force: true, recursive: true }),
      ),
  );
  cleanupWarnings.push(
    ...cleanupResults
      .filter((result) => result.status === "rejected")
      .map((result) => String(result.reason)),
  );
}

function assertReleaseProvenance(provenance) {
  if (
    provenance.channel !== "release" ||
    provenance.commitSha === "unknown" ||
    provenance.dirty
  ) {
    throw new Error(
      `Refusing production package with invalid provenance: ${JSON.stringify(provenance)}`,
    );
  }
}

function assertUnchangedReleaseProvenance(actual, expected) {
  assertReleaseProvenance(actual);
  if (
    actual.buildId !== expected.buildId ||
    actual.commitSha !== expected.commitSha ||
    actual.product !== expected.product ||
    actual.version !== expected.version
  ) {
    throw new Error(
      `Source changed during package build: ${JSON.stringify({ actual, expected })}`,
    );
  }
}

async function nestedLibraryPaths(directory) {
  const matches = [];
  const entries = await fs.readdir(directory, { withFileTypes: true });

  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      matches.push(...(await nestedLibraryPaths(entryPath)));
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".dylib") || entry.name.endsWith(".node"))
    ) {
      matches.push(entryPath);
    }
  }

  return matches;
}

console.log(
  JSON.stringify(
    {
      ok: true,
      appPaths,
      archivedEvidence,
      outputRoot,
      packageEvidence,
      staging: "temporary",
      signed: true,
      signingIdentity,
      buildProvenance,
      cleanupWarnings,
      completedSourceProvenance,
    },
    null,
    2,
  ),
);
