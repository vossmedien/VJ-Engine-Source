import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  installBackupName,
  notarizationArtifactPaths,
  parseNotarySubmission,
  resolveNotaryProfile,
} from "./macos-notarization.mjs";
import { installMacDistribution } from "./macos-install.mjs";
import { verifyPackagePublication } from "./package-evidence.mjs";
import { assertReleaseLeafBootstrap } from "./release-lock.mjs";
import { root } from "./run-command.mjs";

const execFileAsync = promisify(execFile);
const releaseBootstrap = await assertReleaseLeafBootstrap({
  environment: process.env,
  lockPath: path.join(root, "outputs", ".release-lock"),
});
const installRequested = process.argv.includes("--install");
const profile = resolveNotaryProfile();
const paths = notarizationArtifactPaths(root);
const archivedEvidence = releaseBootstrap.archiveRecord.result;
const packagePublication = await verifyPackagePublication({
  appPath: paths.appPath,
  releaseRoot: paths.releaseRoot,
});

await assertDirectory(paths.appPath);
await verifyBundle(paths.appPath);
const buildProvenance = await verifyReleaseProvenance(paths.appPath);
await validateNotaryProfile(profile);
await createArchive(paths.appPath, paths.uploadArchivePath);

const submissionOutput = await capture("xcrun", [
  "notarytool",
  "submit",
  paths.uploadArchivePath,
  "--wait",
  "--output-format",
  "json",
  "--keychain-profile",
  profile,
]);
await writePrivate(paths.submissionPath, submissionOutput);
const submission = parseNotarySubmission(submissionOutput);
if (submission.status !== "Accepted") {
  throw new Error(
    `Apple notarization did not accept the build: ${submission.status}`,
  );
}

await capture("xcrun", [
  "notarytool",
  "log",
  submission.id,
  paths.logPath,
  "--no-progress",
  "--keychain-profile",
  profile,
]);
await fs.chmod(paths.logPath, 0o600);
await inherit("xcrun", ["stapler", "staple", paths.appPath]);
await verifyDistribution(paths.appPath);
await createArchive(paths.appPath, paths.archivePath);
const sha256 = await fileSha256(paths.archivePath);
const installed = installRequested
  ? await installMacDistribution({
      appPath: paths.appPath,
      backupName: installBackupName(),
      backupRoot: path.join(root, "outputs", "backups", "installed-apps"),
      copyApp: (source, target) => inherit("ditto", [source, target]),
      isRunning: () => processIsRunning("VJ Engine"),
      verifyBundle,
      verifyDistribution,
      verifyInstalledRuntime: (appPath) =>
        inherit(process.execPath, [
          "scripts/smoke-release.mjs",
          "--app-path",
          appPath,
          "--allow-app-relocation",
        ]),
      verifyProvenance: (appPath) =>
        verifyInstalledProvenance(appPath, buildProvenance),
    })
  : null;
const report = {
  ok: true,
  appPath: paths.appPath,
  archivePath: paths.archivePath,
  archiveSha256: sha256,
  archivedEvidence,
  buildProvenance,
  packagePublication: packagePublication.receipt,
  submission,
  profile,
  stapled: true,
  gatekeeperAccepted: true,
  installed,
  completedAt: new Date().toISOString(),
};
await writePrivate(paths.reportPath, `${JSON.stringify(report, null, 2)}\n`);
await fs.rm(paths.uploadArchivePath, { force: true });
console.log(JSON.stringify(report, null, 2));

async function verifyReleaseProvenance(appPath) {
  const provenance = JSON.parse(
    await fs.readFile(
      path.join(appPath, "Contents", "Resources", "build-provenance.json"),
      "utf8",
    ),
  );
  const packageJson = JSON.parse(
    await fs.readFile(path.join(root, "package.json"), "utf8"),
  );
  const headSha = (await capture("git", ["rev-parse", "HEAD"])).trim();
  const dirty = (await capture("git", ["status", "--porcelain"])).trim();
  if (
    dirty ||
    provenance.channel !== "release" ||
    provenance.commitSha !== headSha ||
    provenance.dirty !== false ||
    provenance.version !== packageJson.version
  ) {
    throw new Error(
      `Refusing notarization with invalid build provenance: ${JSON.stringify({ dirty: Boolean(dirty), headSha, provenance })}`,
    );
  }
  return provenance;
}

async function verifyInstalledProvenance(appPath, expected) {
  const actual = JSON.parse(
    await fs.readFile(
      path.join(appPath, "Contents", "Resources", "build-provenance.json"),
      "utf8",
    ),
  );
  if (
    actual.buildId !== expected.buildId ||
    actual.commitSha !== expected.commitSha ||
    actual.version !== expected.version
  ) {
    throw new Error(
      `Installed app provenance mismatch: ${JSON.stringify({ actual, expected })}`,
    );
  }
}

async function validateNotaryProfile(name) {
  await capture("xcrun", ["notarytool", "history", "--keychain-profile", name]);
}

async function createArchive(appPath, archivePath) {
  await fs.rm(archivePath, { force: true });
  await inherit("ditto", [
    "-c",
    "-k",
    "--sequesterRsrc",
    "--keepParent",
    appPath,
    archivePath,
  ]);
}

async function verifyDistribution(appPath) {
  await verifyBundle(appPath);
  await inherit("xcrun", ["stapler", "validate", appPath]);
  await inherit("spctl", [
    "--assess",
    "--type",
    "execute",
    "--verbose=4",
    appPath,
  ]);
}

async function verifyBundle(appPath) {
  await inherit("codesign", [
    "--verify",
    "--deep",
    "--strict",
    "--verbose=2",
    appPath,
  ]);
}

async function processIsRunning(name) {
  try {
    await capture("pgrep", ["-x", name]);
    return true;
  } catch (error) {
    if (error.code === 1) return false;
    throw error;
  }
}

async function assertDirectory(target) {
  const stats = await fs.stat(target);
  if (!stats.isDirectory()) {
    throw new Error(`App bundle is missing: ${target}`);
  }
}

async function fileSha256(target) {
  const hash = crypto.createHash("sha256");
  await new Promise((resolve, reject) => {
    createReadStream(target)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", resolve);
  });
  return hash.digest("hex");
}

async function writePrivate(target, contents) {
  await fs.writeFile(target, contents, { mode: 0o600 });
  await fs.chmod(target, 0o600);
}

async function capture(command, args) {
  const { stdout } = await execFileAsync(command, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

async function inherit(command, args) {
  await execFileAsync(command, args, {
    cwd: root,
    maxBuffer: 16 * 1024 * 1024,
  });
}
