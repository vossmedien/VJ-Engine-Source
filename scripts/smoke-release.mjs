import { spawn } from "node:child_process";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { run } from "./run-command.mjs";
import {
  envPositiveInt,
  killProcessTree,
  processTreeRssKb,
} from "./process-guard.mjs";
import { assertReleaseNodeVersion } from "./release-node-preflight.mjs";
import { verifyPackagePublication } from "./package-evidence.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const execFileAsync = promisify(execFile);
assertReleaseNodeVersion();
const releaseSmokeTimeoutMs = envPositiveInt(
  "VJ_ENGINE_RELEASE_SMOKE_TIMEOUT_MS",
  180_000,
);
const releaseSmokeRssLimitMb = envPositiveInt(
  "VJ_ENGINE_SMOKE_RSS_LIMIT_MB",
  4096,
);
const appPath = releaseAppPath(process.argv.slice(2));
const allowAppRelocation = process.argv.includes("--allow-app-relocation");
const executable = path.join(appPath, "Contents", "MacOS", "VJ Engine");
const expectedPackagedProjectRoot = path.join(
  appPath,
  "Contents",
  "Resources",
  "app.asar.unpacked",
);
const packageJson = JSON.parse(
  await fs.readFile(path.join(root, "package.json"), "utf8"),
);
const expectedCommitSha = await gitOutput(["rev-parse", "HEAD"]);
const workingTreeStatus = await gitOutput(["status", "--porcelain"]);
if (workingTreeStatus) {
  throw new Error("Refusing release smoke from a dirty working tree.");
}
const packagePublication = await verifyPackagePublication({
  allowAppRelocation,
  appPath,
  releaseRoot: path.join(root, "outputs", "release"),
});
const smokeDataDir = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-release-smoke-"),
);

try {
  await executeReleaseSmoke();
} finally {
  await fs.rm(smokeDataDir, { force: true, recursive: true });
}

async function executeReleaseSmoke() {
  await assertExecutable(executable);
  await verifySignedBundle(appPath);

  const output = await runReleaseSmoke(executable, smokeDataDir);
  const payload = parseSmokePayload(output);
  const remoteOutput = await runReleaseSmoke(executable, smokeDataDir, {
    VJ_ENGINE_SMOKE_REMOTE: "1",
  });
  const remotePayload = parseSmokePayload(remoteOutput);
  const restartOutput = await runReleaseSmoke(executable, smokeDataDir);
  const restartPayload = parseSmokePayload(restartOutput);
  await verifySignedBundle(appPath);

  if (!payload.ok || payload.process !== "electron-main") {
    throw new Error("Packaged app smoke did not return the expected payload.");
  }
  verifyPackagedRuntimeIdentity(payload);
  verifyPackagedRuntimeIdentity(remotePayload);
  verifyPackagedRuntimeIdentity(restartPayload);
  if (!restartPayload.ok || restartPayload.process !== "electron-main") {
    throw new Error(
      "Packaged app restart smoke did not return the expected payload.",
    );
  }
  if (remotePayload.remoteSmoke?.aiMockJobOk !== true) {
    throw new Error(
      "Packaged app remote smoke did not complete the AI mock job.",
    );
  }
  if (remotePayload.remoteSmoke?.eventModeRunOk !== true) {
    throw new Error(
      "Packaged app remote smoke did not complete the event run.",
    );
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        appPath,
        executable,
        playlistSource: payload.playlistSource,
        publicationBuildId: packagePublication.receipt.buildProvenance.buildId,
        remoteTokenRequired: payload.remote?.tokenRequired === true,
        remoteSmokeOk:
          remotePayload.remoteSmoke?.aiMockJobOk === true &&
          remotePayload.remoteSmoke?.eventModeRunOk === true,
        restartOk: restartPayload.ok === true,
      },
      null,
      2,
    ),
  );
}

function verifyPackagedRuntimeIdentity(payload) {
  if (path.resolve(payload.projectRoot ?? "") !== expectedPackagedProjectRoot) {
    throw new Error(
      `Packaged smoke resolved an unexpected project root: ${payload.projectRoot}`,
    );
  }
  if (
    payload.appVersion !== packageJson.version ||
    payload.architecture !== "arm64" ||
    payload.buildProvenance?.version !== packageJson.version ||
    payload.buildProvenance?.commitSha !== expectedCommitSha ||
    payload.buildProvenance?.channel !== "release" ||
    payload.buildProvenance?.dirty !== false
  ) {
    throw new Error(
      `Packaged smoke has invalid build provenance: ${JSON.stringify(payload.buildProvenance)}`,
    );
  }
}

async function gitOutput(args) {
  const { stdout } = await execFileAsync("git", args, {
    cwd: root,
    encoding: "utf8",
  });
  return stdout.trim();
}

function releaseAppPath(argv) {
  const appPathIndex = argv.indexOf("--app-path");
  if (appPathIndex >= 0) {
    const requestedPath = argv[appPathIndex + 1];
    if (!requestedPath) throw new Error("--app-path requires a value");
    return path.resolve(requestedPath);
  }
  return path.join(
    root,
    "outputs",
    "release",
    "VJ Engine-darwin-arm64",
    "VJ Engine.app",
  );
}

async function assertExecutable(target) {
  try {
    await fs.access(target);
  } catch (error) {
    throw new Error(`Packaged executable is missing: ${target}`, {
      cause: error,
    });
  }
}

async function verifySignedBundle(target) {
  await run("codesign", [
    "--verify",
    "--deep",
    "--strict",
    "--verbose=2",
    target,
  ]);
}

function runReleaseSmoke(target, dataDir, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(target, [], {
      cwd: dataDir,
      env: {
        ...process.env,
        VJ_ENGINE_DATA_DIR: dataDir,
        VJ_ENGINE_REMOTE_DEBUGGING_PORT: "",
        VJ_ENGINE_REMOTE_PORT: "0",
        VJ_ENGINE_SMOKE: "1",
        ...extraEnv,
      },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let abortReason = "";
    let forceKillTimer = null;
    let monitorBusy = false;
    const timeoutTimer = setTimeout(() => {
      abortSmoke(
        `timeout after ${releaseSmokeTimeoutMs}ms`,
        child,
        (reason) => {
          abortReason = reason;
        },
      );
      forceKillTimer = forceKillSmoke(child);
    }, releaseSmokeTimeoutMs);
    const memoryTimer = setInterval(() => {
      if (monitorBusy) {
        return;
      }

      monitorBusy = true;
      processTreeRssKb(child.pid)
        .then((rssKb) => {
          if (
            rssKb !== null &&
            rssKb > releaseSmokeRssLimitMb * 1024 &&
            !abortReason
          ) {
            abortSmoke(
              `rss limit exceeded ${Math.round(
                rssKb / 1024,
              )}MB > ${releaseSmokeRssLimitMb}MB`,
              child,
              (reason) => {
                abortReason = reason;
              },
            );
            forceKillTimer = forceKillSmoke(child);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          monitorBusy = false;
        });
    }, 1000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timeoutTimer);
      clearInterval(memoryTimer);
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
      }
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timeoutTimer);
      clearInterval(memoryTimer);
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
      }

      if (code === 0) {
        resolve(`${stdout}\n${stderr}`);
        return;
      }

      reject(
        new Error(
          `Packaged smoke failed with code ${code}, signal ${
            signal ?? "none"
          }${abortReason ? ` (${abortReason})` : ""}: ${stderr}`,
        ),
      );
    });
  });
}

function abortSmoke(reason, child, setReason) {
  setReason(reason);
  killProcessTree(child.pid, "SIGTERM");
}

function forceKillSmoke(child) {
  return setTimeout(() => {
    killProcessTree(child.pid, "SIGKILL");
  }, 2500);
}

function parseSmokePayload(output) {
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");

  if (start < 0 || end < start) {
    throw new Error(`Packaged smoke did not print JSON: ${output}`);
  }

  return JSON.parse(output.slice(start, end + 1));
}
