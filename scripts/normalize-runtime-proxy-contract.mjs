#!/usr/bin/env node
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { resolveNativeCommand } from "./native-tool-command.mjs";
import { root } from "./run-command.mjs";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`Usage: node scripts/normalize-runtime-proxy-contract.mjs [options]

Normalizes every ready runtime proxy to an explicitly verified CFR stream,
keeps recoverable file/database backups, and persists proxy_frame_rate,
proxy_frame_rate_mode=cfr, and proxy_sha256 in metadata_json.

Options:
  --runtime-root <path>  Runtime root (defaults to the user runtime).
  --dry-run              Report the planned assets without changing files.

Report: outputs/smokes/proxy-contract-migration.report.json`);
  process.exit(0);
}

const options = parseOptions(process.argv.slice(2));
const runtimeRoot = path.resolve(
  options.runtimeRoot ??
    path.join(os.homedir(), "Library/Application Support/vj-engine/runtime"),
);
const databasePath = path.join(runtimeRoot, "library.sqlite3");
const cacheRoot = path.join(runtimeRoot, "cache", "assets");
const reportPath = path.join(
  root,
  "outputs",
  "smokes",
  "proxy-contract-migration.report.json",
);
const timestamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
const backupRoot = path.join(
  runtimeRoot,
  "backups",
  `proxy-contract-${timestamp}`,
);
const ffmpeg = resolveNativeCommand("ffmpeg");
const ffprobe = resolveNativeCommand("ffprobe");

try {
  const report = await normalizeRuntimeProxies();
  await writeReport(report);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  const report = {
    error: error instanceof Error ? error.message : String(error),
    ok: false,
    runtimeRoot,
  };
  await writeReport(report);
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
}

async function normalizeRuntimeProxies() {
  const database = new DatabaseSync(databasePath);
  let rows;
  try {
    rows = database
      .prepare(
        `SELECT id, fps, metadata_json, proxy_path
         FROM assets
         WHERE status = 'ready' AND proxy_path IS NOT NULL
         ORDER BY id`,
      )
      .all();
  } finally {
    database.close();
  }

  const planned = [];
  for (const row of rows) {
    const proxyPath = await validatedProxyPath(row);
    const frameRate = Math.min(60, Number(row.fps));
    if (!Number.isFinite(frameRate) || frameRate <= 0) {
      throw new Error(`missing nominal frame rate for ${String(row.id)}`);
    }
    planned.push({
      assetId: String(row.id),
      frameRate,
      proxyPath,
      row,
    });
  }

  if (options.dryRun) {
    return {
      assetCount: planned.length,
      assets: planned.map(({ assetId, frameRate, proxyPath }) => ({
        assetId,
        frameRate,
        proxyPath,
      })),
      dryRun: true,
      ok: true,
      runtimeRoot,
    };
  }

  await fs.mkdir(backupRoot, { recursive: true });
  const databaseBackupPath = path.join(backupRoot, "library.sqlite3");
  await fs.copyFile(databasePath, databaseBackupPath);

  const writableDatabase = new DatabaseSync(databasePath);
  const results = [];
  try {
    writableDatabase.exec("PRAGMA busy_timeout = 30000");
    const update = writableDatabase.prepare(
      `UPDATE assets
       SET metadata_json = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'ready'`,
    );

    for (const item of planned) {
      results.push(await normalizeProxy(item, update));
    }
  } finally {
    writableDatabase.close();
  }

  return {
    assetCount: results.length,
    assets: results,
    backupRoot,
    databaseBackupPath,
    dryRun: false,
    ok: results.every((result) => result.passed),
    runtimeRoot,
  };
}

async function normalizeProxy(item, update) {
  const { assetId, frameRate, proxyPath, row } = item;
  const metadata = parseMetadata(row.metadata_json, assetId);
  const currentSha256 = await sha256File(proxyPath);
  if (
    metadata.proxy_frame_rate_mode === "cfr" &&
    Number(metadata.proxy_frame_rate) === frameRate &&
    metadata.proxy_sha256 === currentSha256
  ) {
    return {
      assetId,
      frameRate,
      passed: true,
      proxyPath,
      sha256: currentSha256,
      status: "already-verified",
    };
  }

  const backupPath = path.join(backupRoot, "assets", assetId, "proxy.mp4");
  await fs.mkdir(path.dirname(backupPath), { recursive: true });
  await fs.copyFile(proxyPath, backupPath);
  const temporaryPath = path.join(
    path.dirname(proxyPath),
    `.proxy-cfr-${process.pid}.mp4`,
  );
  let replaced = false;

  try {
    await runCaptured(ffmpeg, [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      proxyPath,
      "-map",
      "0:v:0",
      "-an",
      "-vf",
      `fps=${frameRate},format=yuv420p`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-fps_mode",
      "cfr",
      "-movflags",
      "+faststart",
      temporaryPath,
    ]);
    const probe = await probeFrameRate(temporaryPath);
    if (
      !approximatelyEqual(probe.average, frameRate) ||
      !approximatelyEqual(probe.nominal, frameRate)
    ) {
      throw new Error(
        `normalized proxy cadence mismatch for ${assetId}: ${JSON.stringify(probe)}`,
      );
    }
    const proxySha256 = await sha256File(temporaryPath);
    await fs.rename(temporaryPath, proxyPath);
    replaced = true;
    const nextMetadata = {
      ...metadata,
      proxy_frame_rate: frameRate,
      proxy_frame_rate_mode: "cfr",
      proxy_sha256: proxySha256,
    };
    const mutation = update.run(JSON.stringify(nextMetadata), assetId);
    if (Number(mutation.changes) !== 1) {
      throw new Error(`database update missed ready asset ${assetId}`);
    }
    const finalSha256 = await sha256File(proxyPath);
    if (finalSha256 !== proxySha256) {
      throw new Error(`post-replacement hash mismatch for ${assetId}`);
    }
    return {
      assetId,
      backupPath,
      frameRate,
      passed: true,
      proxyPath,
      sha256: finalSha256,
      status: "normalized",
    };
  } catch (error) {
    if (replaced) {
      await fs.copyFile(backupPath, proxyPath);
    }
    throw error;
  } finally {
    await fs.rm(temporaryPath, { force: true });
  }
}

async function validatedProxyPath(row) {
  const assetId = String(row.id);
  if (!/^[a-zA-Z0-9_-]{3,96}$/.test(assetId)) {
    throw new Error(`unsafe asset id ${assetId}`);
  }
  const proxyPath = path.resolve(String(row.proxy_path));
  const realCacheRoot = await fs.realpath(cacheRoot);
  const realProxyPath = await fs.realpath(proxyPath);
  const relative = path.relative(realCacheRoot, realProxyPath);
  if (
    !relative ||
    relative.startsWith("..") ||
    path.isAbsolute(relative) ||
    path.basename(realProxyPath) !== "proxy.mp4"
  ) {
    throw new Error(`proxy is outside the managed cache: ${proxyPath}`);
  }
  return realProxyPath;
}

async function probeFrameRate(filePath) {
  const output = await runCaptured(ffprobe, [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=avg_frame_rate,r_frame_rate",
    "-of",
    "json",
    filePath,
  ]);
  const stream = JSON.parse(output).streams?.[0] ?? {};
  return {
    average: parseFraction(stream.avg_frame_rate),
    nominal: parseFraction(stream.r_frame_rate),
  };
}

function runCaptured(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk) => (stderr += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) resolve(stdout);
      else {
        reject(
          new Error(
            `${path.basename(command)} failed (${String(code ?? signal)}): ${stderr.slice(-2_000)}`,
          ),
        );
      }
    });
  });
}

function parseMetadata(raw, assetId) {
  try {
    const value = JSON.parse(String(raw ?? "{}"));
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {};
  } catch {
    throw new Error(`invalid metadata_json for ${assetId}`);
  }
}

function parseFraction(value) {
  const [numerator, denominator] = String(value ?? "0/1")
    .split("/")
    .map(Number);
  return denominator > 0 ? numerator / denominator : 0;
}

function approximatelyEqual(left, right) {
  return (
    Number.isFinite(left) &&
    Number.isFinite(right) &&
    Math.abs(left - right) <= Math.max(0.001, right * 0.001)
  );
}

async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function parseOptions(args) {
  const parsed = { dryRun: false, runtimeRoot: null };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--dry-run") parsed.dryRun = true;
    else if (argument === "--runtime-root") {
      const value = args[index + 1];
      if (!value) throw new Error("--runtime-root requires a path");
      parsed.runtimeRoot = value;
      index += 1;
    } else {
      throw new Error(`unknown option ${argument}`);
    }
  }
  return parsed;
}

async function writeReport(report) {
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, {
    mode: 0o600,
  });
}
