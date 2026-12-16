#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electronBinary from "electron";
import { writePrivateJsonFile } from "./network-smoke-helpers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reportPath = path.resolve(
  process.env.VJ_ENGINE_SQLITE_REPORT ||
    "outputs/smokes/sqlite-runtime.report.json",
);
const adapterPath = path.join(root, "dist-electron", "sqliteDatabase.js");
const source = `
const adapter = require(${JSON.stringify(adapterPath)});
const support = adapter.sqliteRuntimeSupport();
const database = new adapter.DatabaseSync(":memory:");
try {
  database.exec("CREATE TABLE smoke (id TEXT PRIMARY KEY)");
  database.prepare("INSERT INTO smoke (id) VALUES (?)").run("ok");
  const row = database.prepare("SELECT id, sqlite_version() AS sqliteVersion FROM smoke").get();
  console.log(JSON.stringify({
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    ok: support.ok && row.id === "ok",
    reasons: support.reasons,
    sqliteVersion: row.sqliteVersion,
  }));
} finally {
  database.close();
}
`;

const runtime = await runElectronNode(source);
const payload = parsePayload(runtime.stdout);
const warningDetected = /ExperimentalWarning|experimental feature/i.test(
  runtime.stderr,
);
const report = {
  checkedAt: new Date().toISOString(),
  electronVersion: payload?.electronVersion ?? null,
  nodeVersion: payload?.nodeVersion ?? null,
  ok:
    runtime.exitCode === 0 &&
    !runtime.timedOut &&
    !warningDetected &&
    payload?.ok === true,
  runtimeExitCode: runtime.exitCode,
  runtimeTimedOut: runtime.timedOut,
  sqliteVersion: payload?.sqliteVersion ?? null,
  supportReasons: Array.isArray(payload?.reasons) ? payload.reasons : [],
  warningDetected,
};

await fs.mkdir(path.dirname(reportPath), { recursive: true });
await writePrivateJsonFile(reportPath, report);
console.log(JSON.stringify({ ...report, reportPath }, null, 2));
if (!report.ok) {
  process.exitCode = 1;
}

function runElectronNode(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(electronBinary, ["-e", script], {
      cwd: root,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, 15_000);

    child.stdout.on("data", (chunk) => {
      stdout = `${stdout}${chunk}`.slice(-16_384);
    });
    child.stderr.on("data", (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-16_384);
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("close", (exitCode) => {
      clearTimeout(timeout);
      resolve({ exitCode, stderr, stdout, timedOut });
    });
  });
}

function parsePayload(stdout) {
  for (const line of String(stdout).trim().split(/\r?\n/).reverse()) {
    try {
      const value = JSON.parse(line);
      if (value && typeof value === "object") {
        return value;
      }
    } catch {
      continue;
    }
  }
  return null;
}
