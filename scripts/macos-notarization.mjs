import fs from "node:fs/promises";
import path from "node:path";

export const defaultNotaryProfile = "displaypilot-notary";

export function resolveNotaryProfile(env = process.env) {
  return env.VJ_ENGINE_NOTARY_PROFILE?.trim() || defaultNotaryProfile;
}

export function notarizationArtifactPaths(root) {
  const releaseRoot = path.join(root, "outputs", "release");
  const appPath = path.join(
    releaseRoot,
    "VJ Engine-darwin-arm64",
    "VJ Engine.app",
  );

  return {
    releaseRoot,
    appPath,
    archivePath: path.join(releaseRoot, "VJ Engine-macos-arm64.zip"),
    uploadArchivePath: path.join(releaseRoot, ".VJ Engine-notary-upload.zip"),
    submissionPath: path.join(
      releaseRoot,
      "VJ Engine-notarization-submission.json",
    ),
    logPath: path.join(releaseRoot, "VJ Engine-notarization-log.json"),
    reportPath: path.join(releaseRoot, "VJ Engine-notarization-report.json"),
  };
}

export async function archiveNotarizationEvidence(
  root,
  { fsApi = fs, label = "previous", now = () => new Date() } = {},
) {
  const paths = notarizationArtifactPaths(root);
  const evidencePaths = [
    paths.archivePath,
    paths.uploadArchivePath,
    paths.submissionPath,
    paths.logPath,
    paths.reportPath,
  ];
  return archivePaths(paths.releaseRoot, evidencePaths, {
    fsApi,
    label,
    now,
  });
}

export async function archivePackageReleaseArtifacts(
  root,
  {
    buildIds = [],
    fsApi = fs,
    label = "before-package",
    now = () => new Date(),
  } = {},
) {
  const paths = notarizationArtifactPaths(root);
  const releaseEntries = await fsApi
    .readdir(paths.releaseRoot, { withFileTypes: true })
    .catch((error) => {
      if (error?.code === "ENOENT") return [];
      throw error;
    });
  const stalePaths = releaseEntries
    .filter((entry) => entry.name !== "archive" && entry.name !== "evidence")
    .map((entry) => path.join(paths.releaseRoot, entry.name));
  for (const buildId of new Set(buildIds.map(safeSegment).filter(Boolean))) {
    stalePaths.push(path.join(paths.releaseRoot, "evidence", buildId));
  }

  return archivePaths(paths.releaseRoot, stalePaths, {
    fsApi,
    label,
    now,
    preserveEvidencePath: true,
  });
}

async function archivePaths(
  releaseRoot,
  sourcePaths,
  { fsApi, label, now, preserveEvidencePath = false },
) {
  const existing = [];
  for (const sourcePath of [...new Set(sourcePaths)].sort()) {
    try {
      await fsApi.lstat(sourcePath);
      existing.push(sourcePath);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  if (!existing.length) return null;

  const timestamp = now()
    .toISOString()
    .replace(/[^0-9TZ]/gu, "");
  const archiveRoot = await createUniqueArchiveRoot(
    path.join(releaseRoot, "archive"),
    `${timestamp}-${safeSegment(label)}`,
    fsApi,
  );
  const evidenceRoot = path.join(releaseRoot, "evidence");
  const archived = [];
  const completedMoves = [];
  try {
    for (const sourcePath of existing) {
      const targetPath =
        preserveEvidencePath && path.dirname(sourcePath) === evidenceRoot
          ? path.join(archiveRoot, "evidence", path.basename(sourcePath))
          : path.join(archiveRoot, path.basename(sourcePath));
      await fsApi.mkdir(path.dirname(targetPath), { recursive: true });
      await fsApi.rename(sourcePath, targetPath);
      completedMoves.push({ sourcePath, targetPath });
      archived.push(targetPath);
    }
  } catch (error) {
    const rollbackErrors = [];
    for (const move of completedMoves.reverse()) {
      try {
        await fsApi.mkdir(path.dirname(move.sourcePath), { recursive: true });
        await fsApi.rename(move.targetPath, move.sourcePath);
      } catch (rollbackError) {
        rollbackErrors.push(String(rollbackError));
      }
    }
    throw new Error(
      `Could not archive stale release artifacts without data loss${
        rollbackErrors.length
          ? `; rollback errors: ${rollbackErrors.join(" | ")}`
          : ""
      }`,
      { cause: error },
    );
  }
  return { archiveRoot, archived };
}

async function createUniqueArchiveRoot(parentRoot, baseName, fsApi) {
  await fsApi.mkdir(parentRoot, { recursive: true });
  for (let attempt = 1; ; attempt += 1) {
    const suffix = attempt === 1 ? "" : `-${attempt}`;
    const candidate = path.join(parentRoot, `${baseName}${suffix}`);
    try {
      await fsApi.mkdir(candidate, { recursive: false });
      return candidate;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  }
}

function safeSegment(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]+/gu, "-");
}

export function parseNotarySubmission(output) {
  let payload;
  try {
    payload = JSON.parse(output);
  } catch (error) {
    throw new Error("notarytool returned invalid JSON.", { cause: error });
  }

  const id = typeof payload.id === "string" ? payload.id.trim() : "";
  const status =
    typeof payload.status === "string" ? payload.status.trim() : "";
  if (!id || !status) {
    throw new Error("notarytool response is missing id or status.");
  }

  return { id, status };
}

export function installBackupName(date = new Date()) {
  const timestamp = date
    .toISOString()
    .replace(/[-:]/gu, "")
    .replace(/\.\d{3}Z$/u, "Z");
  return `VJ Engine-${timestamp}.app`;
}
