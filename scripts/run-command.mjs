import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { killProcessTree, processTreeRssKb } from "./process-guard.mjs";
import { assertReleaseNodeVersion } from "./release-node-preflight.mjs";

export const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

export function releaseNodeInvocation(
  args,
  { actualVersion = process.versions.node, executable = process.execPath } = {},
) {
  assertReleaseNodeVersion(actualVersion);
  if (!path.isAbsolute(executable)) {
    throw new Error(
      `Release Node executable must be absolute; received ${JSON.stringify(executable)}.`,
    );
  }
  return { args: [...args], command: executable };
}

export function runReleaseNode(args, options = {}) {
  const { actualNodeVersion, nodeExecutable, ...runOptions } = options;
  const invocation = releaseNodeInvocation(args, {
    actualVersion: actualNodeVersion,
    executable: nodeExecutable,
  });
  return run(invocation.command, invocation.args, runOptions);
}

export async function resolveReleasePnpmEntrypoint({
  environment = process.env,
  fsApi = fs,
  nodeExecutable = process.execPath,
} = {}) {
  const resolvedNodeExecutable = await fsApi.realpath(nodeExecutable);
  const bundledEntrypoint = path.resolve(
    path.dirname(resolvedNodeExecutable),
    "..",
    "lib",
    "node_modules",
    "corepack",
    "dist",
    "pnpm.js",
  );
  const configured = environment.VJ_ENGINE_RELEASE_PNPM_ENTRY?.trim();
  const requestedEntrypoint = configured
    ? await fsApi.realpath(configured)
    : await fsApi.realpath(bundledEntrypoint);
  const expectedEntrypoint = await fsApi.realpath(bundledEntrypoint);
  if (requestedEntrypoint !== expectedEntrypoint) {
    throw new Error(
      `Release pnpm must use the Corepack entrypoint bundled with ${resolvedNodeExecutable}; received ${requestedEntrypoint}.`,
    );
  }
  const header = await fsApi.readFile(expectedEntrypoint, { encoding: "utf8" });
  if (!/^#!.*\bnode\b/mu.test(header.slice(0, 256))) {
    throw new Error(
      `Release pnpm entrypoint is not a Node CLI: ${expectedEntrypoint}.`,
    );
  }
  return expectedEntrypoint;
}

export async function runReleasePnpm(args, options = {}) {
  const {
    environment = process.env,
    fsApi,
    nodeExecutable,
    ...runOptions
  } = options;
  const entrypoint = await resolveReleasePnpmEntrypoint({
    environment,
    fsApi,
    nodeExecutable,
  });
  return runReleaseNode([entrypoint, ...args], {
    ...runOptions,
    env: { ...environment, ...runOptions.env },
    nodeExecutable,
  });
}

export function electronLaunchArgs(entry = ".") {
  const args = ["exec", "electron", entry];

  return process.platform === "darwin"
    ? [
        ...args,
        "-ApplePersistenceIgnoreState",
        "YES",
        "-NSQuitAlwaysKeepsWindows",
        "NO",
      ]
    : args;
}

export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? root,
      detached: Boolean(options.killTreeOnAbort),
      env: { ...process.env, ...options.env },
      stdio: options.stdio ?? "inherit",
    });
    const label = `${command} ${args.join(" ")}`;
    const timeoutMs = positiveNumber(options.timeoutMs);
    const rssLimitKb = positiveNumber(options.rssLimitMb) * 1024;
    let abortReason = "";
    let forceKillTimer = null;
    let monitorBusy = false;
    let memoryTimer = null;
    let timeoutTimer = null;

    const clearGuards = () => {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (memoryTimer) {
        clearInterval(memoryTimer);
        memoryTimer = null;
      }
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
        forceKillTimer = null;
      }
    };

    const abort = (reason) => {
      if (abortReason) {
        return;
      }

      abortReason = reason;
      killProcessTree(child.pid, "SIGTERM");
      forceKillTimer = setTimeout(() => {
        killProcessTree(child.pid, "SIGKILL");
      }, 2500);
    };

    if (timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        abort(`timeout after ${timeoutMs}ms`);
      }, timeoutMs);
    }

    if (rssLimitKb > 0) {
      memoryTimer = setInterval(() => {
        if (monitorBusy) {
          return;
        }

        monitorBusy = true;
        processTreeRssKb(child.pid)
          .then((rssKb) => {
            if (rssKb !== null && rssKb > rssLimitKb) {
              abort(
                `rss limit exceeded ${Math.round(rssKb / 1024)}MB > ${Math.round(
                  rssLimitKb / 1024,
                )}MB`,
              );
            }
          })
          .catch(() => undefined)
          .finally(() => {
            monitorBusy = false;
          });
      }, 1000);
    }

    child.on("error", (error) => {
      clearGuards();
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearGuards();

      if (code === 0) {
        resolve();
        return;
      }

      reject(
        new Error(
          `${label} failed with code ${code}, signal ${signal ?? "none"}${
            abortReason ? ` (${abortReason})` : ""
          }`,
        ),
      );
    });
  });
}

function positiveNumber(value) {
  return Number.isFinite(Number(value)) && Number(value) > 0
    ? Number(value)
    : 0;
}
