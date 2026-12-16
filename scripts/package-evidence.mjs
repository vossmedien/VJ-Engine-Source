import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export async function writePackageEvidence({
  appPath,
  buildProvenance,
  bundleIdentity,
  inventory,
  packageJson,
  reportedAppPath = appPath,
  releaseRoot,
}) {
  const evidenceRoot = path.join(
    releaseRoot,
    "evidence",
    safeSegment(buildProvenance.buildId),
  );
  const asarPath = path.join(appPath, "Contents", "Resources", "app.asar");
  const reportPath = path.join(evidenceRoot, "package-inventory.json");
  const report = {
    appPath: reportedAppPath,
    appSizeBytes: await directorySize(appPath),
    asarSizeBytes: (await fs.stat(asarPath)).size,
    buildProvenance,
    bundleIdentity,
    inventory,
    ok: true,
    declaredRuntimeDependencies: packageJson.dependencies ?? {},
    runtimeDependencies: inventory.runtimeDependencies,
  };
  await fs.mkdir(evidenceRoot, { recursive: true });
  const temporaryReportPath = path.join(
    evidenceRoot,
    `.package-inventory-${randomUUID()}.json.tmp`,
  );
  await fs.writeFile(
    temporaryReportPath,
    `${JSON.stringify(report, null, 2)}\n`,
    {
      mode: 0o644,
    },
  );
  await fs.rename(temporaryReportPath, reportPath);
  return { evidenceRoot, report, reportPath };
}

export async function publishPackageArtifacts({
  candidateAppDirectory,
  candidateEvidenceDirectory,
  finalAppDirectory,
  finalEvidenceDirectory,
  fsApi = fs,
  now = () => new Date(),
}) {
  const releaseRoot = path.dirname(finalAppDirectory);
  const receiptPath = packagePublicationReceiptPath(releaseRoot);
  await Promise.all([
    assertDirectory(candidateAppDirectory, fsApi, "candidate app"),
    assertDirectory(candidateEvidenceDirectory, fsApi, "candidate evidence"),
    assertAbsent(finalAppDirectory, fsApi),
    assertAbsent(finalEvidenceDirectory, fsApi),
    assertAbsent(receiptPath, fsApi),
  ]);
  await Promise.all([
    fsApi.mkdir(path.dirname(finalAppDirectory), { recursive: true }),
    fsApi.mkdir(path.dirname(finalEvidenceDirectory), { recursive: true }),
  ]);

  const moves = [
    { source: candidateAppDirectory, target: finalAppDirectory },
    { source: candidateEvidenceDirectory, target: finalEvidenceDirectory },
  ];
  const completed = [];
  try {
    for (const move of moves) {
      await fsApi.rename(move.source, move.target);
      completed.push(move);
    }
    const receipt = await buildPackagePublicationReceipt({
      finalAppDirectory,
      finalEvidenceDirectory,
      fsApi,
      now,
      releaseRoot,
    });
    await writeAtomicJson(receiptPath, receipt, fsApi);
    return {
      appDirectory: finalAppDirectory,
      evidenceDirectory: finalEvidenceDirectory,
      receipt,
      receiptPath,
    };
  } catch (error) {
    const rollbackErrors = [];
    for (const move of completed.reverse()) {
      try {
        await fsApi.rename(move.target, move.source);
      } catch (rollbackError) {
        rollbackErrors.push(String(rollbackError));
      }
    }
    for (const move of moves) {
      try {
        await fsApi.rm(move.target, { force: true, recursive: true });
      } catch (cleanupError) {
        rollbackErrors.push(`cleanup ${move.target}: ${String(cleanupError)}`);
      }
    }
    try {
      await fsApi.rm(receiptPath, { force: true });
    } catch (cleanupError) {
      rollbackErrors.push(`cleanup ${receiptPath}: ${String(cleanupError)}`);
    }
    throw new Error(
      `Could not atomically publish package candidate and evidence${
        rollbackErrors.length
          ? `; rollback errors: ${rollbackErrors.join(" | ")}`
          : ""
      }`,
      { cause: error },
    );
  }
}

export function packagePublicationReceiptPath(releaseRoot) {
  return path.join(releaseRoot, "package-publication.json");
}

export async function verifyPackagePublication({
  allowAppRelocation = false,
  appPath,
  fsApi = fs,
  releaseRoot,
}) {
  const receiptPath = packagePublicationReceiptPath(releaseRoot);
  const receipt = JSON.parse(await fsApi.readFile(receiptPath, "utf8"));
  if (
    receipt?.protocolVersion !== 1 ||
    typeof receipt.appPath !== "string" ||
    typeof receipt.evidenceReportPath !== "string" ||
    typeof receipt.evidenceSha256 !== "string" ||
    !receipt.buildProvenance
  ) {
    throw new Error(`Package publication receipt is invalid: ${receiptPath}`);
  }
  const publishedAppPath = path.resolve(receipt.appPath);
  const evidenceReportPath = path.resolve(receipt.evidenceReportPath);
  if (
    !isWithin(releaseRoot, publishedAppPath) ||
    !isWithin(releaseRoot, evidenceReportPath)
  ) {
    throw new Error("Package publication receipt escapes the release root");
  }
  if (!allowAppRelocation && path.resolve(appPath) !== publishedAppPath) {
    throw new Error("Package publication receipt app path mismatch");
  }

  const evidenceContents = await fsApi.readFile(evidenceReportPath);
  if (sha256(evidenceContents) !== receipt.evidenceSha256) {
    throw new Error("Package publication evidence digest mismatch");
  }
  const evidence = JSON.parse(evidenceContents.toString("utf8"));
  const appProvenance = JSON.parse(
    await fsApi.readFile(
      path.join(appPath, "Contents", "Resources", "build-provenance.json"),
      "utf8",
    ),
  );
  if (
    evidence?.ok !== true ||
    path.resolve(evidence.appPath ?? "") !== publishedAppPath ||
    !samePublicationProvenance(
      evidence.buildProvenance,
      receipt.buildProvenance,
    ) ||
    !samePublicationProvenance(appProvenance, receipt.buildProvenance)
  ) {
    throw new Error("Package publication provenance mismatch");
  }
  return { appProvenance, evidence, receipt, receiptPath };
}

async function buildPackagePublicationReceipt({
  finalAppDirectory,
  finalEvidenceDirectory,
  fsApi,
  now,
  releaseRoot,
}) {
  const evidenceReportPath = path.join(
    finalEvidenceDirectory,
    "package-inventory.json",
  );
  const evidenceContents = await fsApi.readFile(evidenceReportPath);
  const evidence = JSON.parse(evidenceContents.toString("utf8"));
  const appPath = path.resolve(evidence.appPath ?? "");
  const expectedAppRoot = path.resolve(finalAppDirectory);
  if (
    evidence?.ok !== true ||
    !evidence.buildProvenance ||
    !isWithin(expectedAppRoot, appPath) ||
    !isWithin(releaseRoot, evidenceReportPath)
  ) {
    throw new Error("Package evidence is not publishable");
  }
  const { buildId, commitSha, version } = evidence.buildProvenance;
  if (
    ![buildId, commitSha, version].every(
      (value) => typeof value === "string" && value,
    )
  ) {
    throw new Error("Package evidence provenance is incomplete");
  }
  return {
    appPath,
    buildProvenance: { buildId, commitSha, version },
    evidenceReportPath: path.resolve(evidenceReportPath),
    evidenceSha256: sha256(evidenceContents),
    protocolVersion: 1,
    publishedAt: now().toISOString(),
  };
}

async function writeAtomicJson(target, value, fsApi) {
  const temporaryPath = path.join(
    path.dirname(target),
    `.${path.basename(target)}-${randomUUID()}.tmp`,
  );
  try {
    await fsApi.writeFile(
      temporaryPath,
      `${JSON.stringify(value, null, 2)}\n`,
      { flag: "wx", mode: 0o600 },
    );
    await fsApi.rename(temporaryPath, target);
  } catch (error) {
    await fsApi.rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function samePublicationProvenance(actual, expected) {
  return (
    actual?.buildId === expected?.buildId &&
    actual?.commitSha === expected?.commitSha &&
    actual?.version === expected?.version
  );
}

function isWithin(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

async function assertDirectory(target, fsApi, label) {
  const stats = await fsApi.stat(target).catch(() => null);
  if (!stats?.isDirectory()) {
    throw new Error(`Package ${label} is missing: ${target}`);
  }
}

async function assertAbsent(target, fsApi) {
  try {
    await fsApi.lstat(target);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  throw new Error(`Refusing to replace unarchived release artifact: ${target}`);
}

async function directorySize(directory) {
  let total = 0;
  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      total += await directorySize(entryPath);
    } else if (entry.isFile()) {
      total += (await fs.stat(entryPath)).size;
    }
  }
  return total;
}

function safeSegment(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]+/gu, "-");
}
