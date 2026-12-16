import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptsRoot = path.dirname(fileURLToPath(import.meta.url));
const defaultProjectRoot = path.resolve(scriptsRoot, "..");
const workflowByMode = {
  notarize: "scripts/notarize-macos.mjs",
  notarized: "scripts/package-smoke-notarize-install-macos.mjs",
  package: "scripts/package-macos.mjs",
  smoke: "scripts/package-and-smoke-release.mjs",
};
const archiveTokenVariable = "VJ_ENGINE_RELEASE_ARTIFACTS_ARCHIVED_FOR_TOKEN";
const archiveResultVariable = "VJ_ENGINE_RELEASE_ARCHIVE_RESULT";
const lockTokenVariable = "VJ_ENGINE_RELEASE_LOCK_TOKEN";

export async function runReleaseEntry(
  mode,
  {
    acquireLock,
    archiveArtifacts,
    assertNodeVersion,
    environment = process.env,
    projectRoot = defaultProjectRoot,
    releaseLock,
    runCapacity,
    runWorkflow,
  } = {},
) {
  if (!Object.hasOwn(workflowByMode, mode)) {
    throw new Error(
      `Unknown release mode ${JSON.stringify(mode)}; expected ${Object.keys(workflowByMode).join(", ")}.`,
    );
  }

  const lockPath = path.join(projectRoot, "outputs", ".release-lock");
  const lockApi = releaseLock ?? (await import("./release-lock.mjs"));
  const inheritedToken = environment[lockTokenVariable]?.trim();
  const lockedTask = async (token) => {
    await lockApi.assertOwnedReleaseLock(lockPath, token);
    return withReleaseEnvironment(environment, token, () =>
      runLockedRelease(mode, {
        archiveArtifacts,
        assertNodeVersion,
        environment,
        lockApi,
        lockPath,
        projectRoot,
        runCapacity,
        runWorkflow,
        token,
      }),
    );
  };

  if (inheritedToken) return lockedTask(inheritedToken);

  const lock = acquireLock ?? lockApi.withReleaseLock;
  return lock({
    lockPath,
    task: lockedTask,
  });
}

async function runLockedRelease(
  mode,
  {
    archiveArtifacts,
    assertNodeVersion,
    environment,
    lockApi,
    lockPath,
    projectRoot,
    runCapacity,
    runWorkflow,
    token,
  },
) {
  let archiveRecord = await lockApi.readReleaseArchiveRecord(lockPath, token);
  if (!archiveRecord) {
    const archive = archiveArtifacts ?? defaultArchiveArtifacts;
    const archivedEvidence = await archive({ environment, mode, projectRoot });
    archiveRecord = await lockApi.writeReleaseArchiveRecord(
      lockPath,
      token,
      archivedEvidence,
    );
  }
  const archivedEvidence = archiveRecord.result ?? null;
  environment[archiveTokenVariable] = token;
  environment[archiveResultVariable] = JSON.stringify(archivedEvidence);

  const assertNode = assertNodeVersion ?? defaultAssertNodeVersion;
  const nodePreflight = await assertNode();
  const capacity = runCapacity ?? defaultRunCapacity;
  await capacity({ environment, projectRoot });
  const workflow = runWorkflow ?? defaultRunWorkflow;
  await workflow(mode, { environment, projectRoot });

  return { archivedEvidence, mode, nodePreflight, ok: true };
}

async function defaultArchiveArtifacts({ environment, mode, projectRoot }) {
  const notarization = await import("./macos-notarization.mjs");
  const packageJson = JSON.parse(
    await fs.readFile(path.join(projectRoot, "package.json"), "utf8"),
  );
  if (mode === "notarize") {
    return notarization.archiveNotarizationEvidence(projectRoot, {
      label: `before-notary-${packageJson.version}`,
    });
  }

  const { createBuildProvenance } = await import("./build-provenance.mjs");
  const provenance = await createBuildProvenance({
    environment: {
      ...environment,
      VJ_ENGINE_BUILD_SHA: "",
      VJ_ENGINE_RELEASE_CHANNEL: "release",
    },
    packageJson,
    projectRoot,
  });
  return notarization.archivePackageReleaseArtifacts(projectRoot, {
    buildIds: [provenance.buildId, provenance.buildId.replace(/-dirty$/u, "")],
    label: `before-package-${packageJson.version}`,
  });
}

async function defaultAssertNodeVersion() {
  const { assertReleaseNodeVersion } =
    await import("./release-node-preflight.mjs");
  return assertReleaseNodeVersion();
}

async function defaultRunCapacity({ projectRoot }) {
  const { runReleaseNode } = await import("./run-command.mjs");
  await runReleaseNode(
    ["scripts/live-smoke-capacity.mjs", "--wait", "--timeout-ms", "600000"],
    { cwd: projectRoot },
  );
}

async function defaultRunWorkflow(mode, { projectRoot }) {
  await import(
    pathToFileURL(path.join(projectRoot, workflowByMode[mode])).href
  );
}

async function withReleaseEnvironment(environment, token, task) {
  const previous = new Map(
    [
      archiveResultVariable,
      archiveTokenVariable,
      lockTokenVariable,
      "VJ_ENGINE_RELEASE_CHANNEL",
    ].map((name) => [name, environment[name]]),
  );
  environment[lockTokenVariable] = token;
  environment.VJ_ENGINE_RELEASE_CHANNEL = "release";
  try {
    return await task();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete environment[name];
      else environment[name] = value;
    }
  }
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  await runReleaseEntry(process.argv[2]);
}
