#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { writePrivateJsonFile } from "./network-smoke-helpers.mjs";
import {
  buildSshArgs,
  classifySshFailure,
  evaluateServerProbe,
  parseProbeOutput,
} from "./server-ssh-preflight-core.mjs";

async function main() {
  let reportPath = path.resolve(
    "outputs/smokes/server-ssh-preflight.report.json",
  );

  try {
    const options = parseArgs(process.argv.slice(2));
    reportPath = path.resolve(options.reportJson || reportPath);
    validateOptions(options);
    await validateIdentity(options.identity);
    const transport = await runProbe(options);
    const probe = parseProbeOutput(transport.stdout);
    const evaluation = evaluateServerProbe(probe);
    const blocker = transport.ok
      ? evaluation.ok
        ? null
        : "server-prerequisites-missing"
      : classifySshFailure(transport.stderr, transport.timedOut);
    const report = {
      checkedAt: new Date().toISOString(),
      ok: transport.ok && evaluation.ok,
      target: "[ssh-target-redacted]",
      identityConfigured: Boolean(options.identity),
      transport: {
        batchMode: true,
        blocker,
        exitCode: transport.exitCode,
        passwordAuthentication: false,
        strictHostKeyChecking: true,
        timedOut: transport.timedOut,
      },
      probe,
      checks: evaluation.checks,
    };

    await writeReport(reportPath, report);
    console.log(JSON.stringify({ ...report, reportPath }, null, 2));
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    const report = {
      checkedAt: new Date().toISOString(),
      ok: false,
      target: "[ssh-target-redacted]",
      transport: {
        blocker: safeSetupError(error),
      },
    };
    await writeReport(reportPath, report);
    console.error(JSON.stringify({ ...report, reportPath }, null, 2));
    process.exitCode = 1;
  }
}

function parseArgs(args) {
  const result = {
    identity: process.env.VJ_ENGINE_SERVER_SSH_IDENTITY || "",
    port: 22,
    reportJson: "",
    target: process.env.VJ_ENGINE_SERVER_SSH_TARGET || "",
    timeoutMs: 15_000,
  };

  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    const value = args[index + 1];
    if (!key.startsWith("--") || !value || value.startsWith("--")) {
      throw new Error(`invalid_argument:${key}`);
    }
    if (key === "--target") result.target = value;
    else if (key === "--identity") result.identity = path.resolve(value);
    else if (key === "--port") result.port = Number(value);
    else if (key === "--timeout-ms") result.timeoutMs = Number(value);
    else if (key === "--report-json") result.reportJson = value;
    else throw new Error(`unknown_argument:${key}`);
    index += 1;
  }

  return result;
}

function validateOptions(input) {
  if (!input.target) throw new Error("ssh_target_required");
  const hasControlCharacter = [...input.target].some(
    (character) => character.charCodeAt(0) < 32,
  );
  if (
    /\s/.test(input.target) ||
    hasControlCharacter ||
    input.target.startsWith("-")
  ) {
    throw new Error("invalid_ssh_target");
  }
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65_535) {
    throw new Error("invalid_ssh_port");
  }
  if (
    !Number.isInteger(input.timeoutMs) ||
    input.timeoutMs < 1_000 ||
    input.timeoutMs > 120_000
  ) {
    throw new Error("invalid_timeout");
  }
}

async function validateIdentity(identity) {
  if (!identity) return;
  const stat = await fs.stat(identity);
  if (!stat.isFile()) throw new Error("ssh_identity_not_file");
  if ((stat.mode & 0o077) !== 0) throw new Error("ssh_identity_permissions");
}

async function runProbe(input) {
  const sshBin = process.env.VJ_ENGINE_SSH_BIN || "ssh";
  const child = spawn(sshBin, buildSshArgs(input), {
    env: process.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  let timedOut = false;
  child.stdout.on("data", (chunk) => {
    stdout = `${stdout}${chunk}`.slice(-65_536);
  });
  child.stderr.on("data", (chunk) => {
    stderr = `${stderr}${chunk}`.slice(-16_384);
  });
  child.stdin.on("error", () => undefined);
  try {
    child.stdin.end(REMOTE_PROBE);

    const result = await new Promise((resolve, reject) => {
      let forceKillTimer;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        forceKillTimer = setTimeout(() => child.kill("SIGKILL"), 1_000);
        forceKillTimer.unref();
      }, input.timeoutMs);
      child.once("error", (error) => {
        clearTimeout(timer);
        clearTimeout(forceKillTimer);
        reject(error);
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        clearTimeout(forceKillTimer);
        resolve({ exitCode: code, ok: code === 0 && !timedOut });
      });
    });

    return { ...result, stderr, stdout, timedOut };
  } catch (error) {
    stopProbeChild(child);
    throw error;
  }
}

function stopProbeChild(child) {
  child.stdin?.destroy();
  child.stdout?.destroy();
  child.stderr?.destroy();
  if (child.exitCode === null && child.signalCode === null) {
    try {
      child.kill("SIGKILL");
    } catch {
      // The child may have exited between the state check and kill.
    }
  }
}

async function writeReport(filePath, report) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await writePrivateJsonFile(filePath, report);
}

function safeSetupError(error) {
  const code = typeof error?.code === "string" ? error.code : "";
  const message = String(error?.message ?? error ?? "");
  if (code === "ENOENT") return "ssh-client-or-identity-missing";
  if (message.includes("ssh_target_required")) return "ssh-target-required";
  if (message.includes("ssh_identity_permissions")) {
    return "ssh-identity-permissions";
  }
  if (message.includes("ssh_identity_not_file")) return "ssh-identity-invalid";
  if (message.includes("invalid_ssh_target")) return "ssh-target-invalid";
  if (message.includes("invalid_ssh_port")) return "ssh-port-invalid";
  if (message.includes("invalid_timeout")) return "ssh-timeout-invalid";
  if (message.includes("argument")) return "invalid-argument";
  return "preflight-setup-failed";
}

const REMOTE_PROBE = String.raw`set -u
has() { command -v "$1" >/dev/null 2>&1 && printf '1' || printf '0'; }
version() { command -v "$1" >/dev/null 2>&1 && "$1" --version 2>/dev/null | head -n 1 || true; }
service_manager=none
command -v systemctl >/dev/null 2>&1 && service_manager=systemd
command -v launchctl >/dev/null 2>&1 && service_manager=launchd
printf 'vj_preflight_version=1\n'
printf 'os=%s\n' "$(uname -s 2>/dev/null || true)"
printf 'arch=%s\n' "$(uname -m 2>/dev/null || true)"
printf 'python_version=%s\n' "$(version python3)"
printf 'node_version=%s\n' "$(version node)"
printf 'pnpm_version=%s\n' "$(version pnpm)"
printf 'ffmpeg=%s\n' "$(has ffmpeg)"
printf 'ffprobe=%s\n' "$(has ffprobe)"
printf 'yt_dlp=%s\n' "$(has yt-dlp)"
printf 'service_manager=%s\n' "$service_manager"
test -w "$HOME" && home_writable=1 || home_writable=0
printf 'home_writable=%s\n' "$home_writable"
printf 'disk_available_kb=%s\n' "$(df -Pk "$HOME" 2>/dev/null | awk 'END {print $4 + 0}')"
`;

await main();
