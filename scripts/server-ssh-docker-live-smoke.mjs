#!/usr/bin/env node
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { writePrivateJsonFile } from "./network-smoke-helpers.mjs";
import {
  buildRemoteSshArgs,
  evaluateContainerInspection,
  parseKeyValueOutput,
  parseRemoteSmokeOutput,
  safeRemoteBlocker,
  safeRemoteDiagnostic,
  validateRemoteIdentity,
  validateRemoteTarget,
} from "./server-ssh-docker-live-core.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const IMAGE = "ubuntu:24.04";
const MEMORY_LIMIT_BYTES = 4 * 1024 * 1024 * 1024;
const NANO_CPUS = 2_000_000_000;
const PIDS_LIMIT = 512;

async function main() {
  const startedAt = Date.now();
  const options = parseArgs(process.argv.slice(2));
  const reportPath = path.resolve(options.reportJson);
  const runId = crypto.randomBytes(6).toString("hex");
  const containerName = `vj-engine-live-${runId}`;
  const serviceContainerName = `vj-engine-service-${runId}`;
  const serviceImageName = `vj-engine-live:${runId}`;
  const serviceVolumeName = `vj-engine-service-${runId}`;
  const volumeName = `vj-engine-live-${runId}`;
  const temporaryRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "vj-server-ssh-live-"),
  );
  let stage = "setup";
  let imagePreexisting = false;
  let tunnel = null;
  let report = baseReport(options, startedAt);

  try {
    await validateOptions(options);
    stage = "source-archive";
    const archive = await createSourceArchive(temporaryRoot);
    report.source = {
      archiveBytes: archive.bytes,
      archiveSha256: archive.sha256,
      allowlisted: true,
      secretsIncluded: false,
    };

    stage = "host-preflight";
    const hostBefore = parseKeyValueOutput(
      (
        await runRemoteScript(options, hostPreflightScript(), {
          timeoutMs: options.commandTimeoutMs,
        })
      ).stdout,
    );
    imagePreexisting = hostBefore.image_present === "1";
    report.host = publicHostReport(hostBefore);

    stage = "container-prepare";
    await runRemoteScript(
      options,
      prepareRemoteScript(volumeName, imagePreexisting),
      { timeoutMs: options.commandTimeoutMs },
    );
    await uploadArchive(
      options,
      volumeName,
      archive.path,
      options.commandTimeoutMs,
    );
    await runRemoteScript(
      options,
      createContainerScript(containerName, volumeName),
      { timeoutMs: options.commandTimeoutMs },
    );

    stage = "container-smoke";
    const containerRun = await runRemoteScript(
      options,
      `set -eu\ndocker start -a ${containerName}\n`,
      { allowNonZero: true, timeoutMs: options.smokeTimeoutMs },
    );
    report.containerExitCode = containerRun.exitCode;
    if (containerRun.exitCode !== 0 || containerRun.stderr) {
      report.diagnostic = safeRemoteDiagnostic(containerRun.stderr);
    }
    const parsed = parseRemoteSmokeOutput(containerRun.stdout);
    report.toolchain = publicToolchainReport(parsed.toolchain);
    report.smoke = parsed.report;

    stage = "container-inspect";
    const inspectionRun = await runRemoteScript(
      options,
      inspectContainerScript(containerName),
      { timeoutMs: options.commandTimeoutMs },
    );
    const inspection = evaluateContainerInspection(
      JSON.parse(inspectionRun.stdout),
    );
    report.container = {
      ...inspection,
      cpuLimit: 2,
      image: IMAGE,
      imagePreexisting,
    };
    report.ok = remoteRunPassed(report, containerRun.exitCode);

    stage = "cross-host-service";
    const service = await startRemoteService(options, {
      containerName,
      serviceContainerName,
      serviceImageName,
      serviceVolumeName,
      volumeName,
    });
    stage = "cross-host-tunnel";
    tunnel = await startSshTunnel(options, service.remotePort);
    stage = "cross-host-smoke";
    report.crossHost = await runCrossHostSmoke({
      baseUrl: `http://127.0.0.1:${tunnel.localPort}`,
      root: temporaryRoot,
      token: service.token,
    });
    report.ok = Boolean(report.ok && report.crossHost.ok);
  } catch (error) {
    report.blocker = safeRemoteBlocker(stage, error);
  } finally {
    stage = "cleanup";
    await stopSshTunnel(tunnel);
    const cleanup = await cleanupRemote(
      options,
      containerName,
      volumeName,
      imagePreexisting,
      { serviceContainerName, serviceImageName, serviceVolumeName },
    );
    report.cleanup = cleanup;
    report.ok = Boolean(report.ok && cleanup.ok);
    report.durationMs = Date.now() - startedAt;
    await fs.rm(temporaryRoot, { force: true, recursive: true });
    await fs.mkdir(path.dirname(reportPath), { recursive: true });
    await writePrivateJsonFile(reportPath, report);
    console.log(JSON.stringify({ ...report, reportPath }, null, 2));
    process.exitCode = report.ok ? 0 : 1;
  }
}

function parseArgs(args) {
  const parsed = {
    commandTimeoutMs: 120_000,
    identity: process.env.VJ_ENGINE_SERVER_SSH_IDENTITY || "",
    port: 22,
    reportJson: "outputs/smokes/server-ssh-docker-live-20260714.report.json",
    smokeTimeoutMs: 1_200_000,
    target: process.env.VJ_ENGINE_SERVER_SSH_TARGET || "",
  };
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    const value = args[index + 1];
    if (!key?.startsWith("--") || !value || value.startsWith("--")) {
      throw new Error(`invalid_argument:${key}`);
    }
    if (key === "--target") parsed.target = value;
    else if (key === "--identity") parsed.identity = value;
    else if (key === "--port") parsed.port = Number(value);
    else if (key === "--report-json") parsed.reportJson = value;
    else if (key === "--command-timeout-ms") {
      parsed.commandTimeoutMs = Number(value);
    } else if (key === "--smoke-timeout-ms") {
      parsed.smokeTimeoutMs = Number(value);
    } else throw new Error(`unknown_argument:${key}`);
    index += 1;
  }
  return parsed;
}

async function validateOptions(options) {
  options.target = validateRemoteTarget(options.target);
  options.identity = validateRemoteIdentity(options.identity);
  if (
    !Number.isInteger(options.port) ||
    options.port < 1 ||
    options.port > 65_535
  ) {
    throw new Error("invalid_ssh_port");
  }
  for (const value of [options.commandTimeoutMs, options.smokeTimeoutMs]) {
    if (!Number.isInteger(value) || value < 1_000 || value > 3_600_000) {
      throw new Error("invalid_timeout");
    }
  }
  if (options.identity) {
    const stat = await fs.stat(options.identity);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0) {
      throw new Error("invalid_ssh_identity");
    }
  }
}

function baseReport(options, startedAt) {
  return {
    checkedAt: new Date(startedAt).toISOString(),
    ok: false,
    target: "[ssh-target-redacted]",
    identityConfigured: Boolean(options.identity),
    blocker: null,
  };
}

async function createSourceArchive(temporaryRoot) {
  const stageRoot = path.join(temporaryRoot, "source");
  const archivePath = path.join(temporaryRoot, "source.tar.gz");
  await fs.mkdir(path.join(stageRoot, "scripts"), { recursive: true });
  await fs.mkdir(path.join(stageRoot, "dist-electron"), { recursive: true });
  await fs.cp(path.join(ROOT, "worker"), path.join(stageRoot, "worker"), {
    filter: (source) => !source.includes("__pycache__"),
    recursive: true,
  });
  for (const file of [
    "server-ai-video-worker.mjs",
    "native-tool-command.mjs",
  ]) {
    await fs.copyFile(
      path.join(ROOT, "scripts", file),
      path.join(stageRoot, "scripts", file),
    );
  }
  await fs.copyFile(
    path.join(ROOT, "dist-electron", "googleAiVideo.js"),
    path.join(stageRoot, "dist-electron", "googleAiVideo.js"),
  );
  await fs.writeFile(
    path.join(stageRoot, "run-remote-smoke.sh"),
    REMOTE_SMOKE_SCRIPT,
    { mode: 0o700 },
  );
  await runProcess("tar", ["-czf", archivePath, "-C", stageRoot, "."], {
    timeoutMs: 30_000,
  });
  const bytes = await fs.readFile(archivePath);
  return {
    bytes: bytes.length,
    path: archivePath,
    sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
  };
}

async function uploadArchive(options, volumeName, archivePath, timeoutMs) {
  const archive = await fs.readFile(archivePath, "base64");
  await runRemoteScript(
    options,
    `set -eu
base64 -d <<'VJ_ARCHIVE' | docker run --rm -i --network none --cpus 0.25 \\
  --memory 134217728 --pids-limit 64 -v ${volumeName}:/app ${IMAGE} \\
  sh -c 'tar -xzf - -C /app && chmod 700 /app/run-remote-smoke.sh'
${archive}
VJ_ARCHIVE
docker run --rm --network none --cpus 0.25 --memory 67108864 --pids-limit 32 \\
  -v ${volumeName}:/app:ro ${IMAGE} test -f /app/run-remote-smoke.sh
`,
    { timeoutMs },
  );
}

async function runRemoteScript(options, script, runOptions = {}) {
  return await runProcess(
    process.env.VJ_ENGINE_SSH_BIN || "ssh",
    buildRemoteSshArgs(options),
    {
      allowNonZero: runOptions.allowNonZero,
      stdin: script,
      timeoutMs: runOptions.timeoutMs,
    },
  );
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let forceKillTimer;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      forceKillTimer = setTimeout(() => child.kill("SIGKILL"), 1_000);
      forceKillTimer.unref();
    }, options.timeoutMs ?? 120_000);
    child.stdout.on("data", (chunk) => {
      stdout = `${stdout}${chunk}`.slice(-8 * 1024 * 1024);
    });
    child.stderr.on("data", (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-64 * 1024);
    });
    child.once("error", finishError);
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      clearTimeout(forceKillTimer);
      if (timedOut) {
        finishError(
          Object.assign(new Error("command timed out"), { code: "ETIMEDOUT" }),
        );
      } else if (code !== 0 && !options.allowNonZero) {
        finishError(
          Object.assign(new Error("command failed"), { code, signal }),
        );
      } else {
        resolve({ exitCode: code, signal, stderr, stdout });
      }
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.stdin ?? "");

    function finishError(error) {
      clearTimeout(timer);
      clearTimeout(forceKillTimer);
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
      reject(error);
    }
  });
}

function hostPreflightScript() {
  return `set -eu
docker version --format 'docker_version={{.Server.Version}}'
docker info --format 'docker_arch={{.Architecture}}'
docker info --format 'docker_cpus={{.NCPU}}'
docker info --format 'docker_memory_bytes={{.MemTotal}}'
printf 'docker_free_kb=%s\\n' "$(df -Pk /var/lib/docker | awk 'END {print $4 + 0}')"
printf 'host_fingerprint=%s\\n' "$(sha256sum /etc/machine-id | cut -c1-16)"
docker image inspect ${IMAGE} >/dev/null 2>&1 && image_present=1 || image_present=0
printf 'image_present=%s\\n' "$image_present"
`;
}

function prepareRemoteScript(volumeName, imagePreexisting) {
  return `set -eu
${imagePreexisting ? ":" : `docker pull ${IMAGE} >/dev/null`}
docker volume create ${volumeName} >/dev/null
`;
}

function createContainerScript(containerName, volumeName) {
  return `set -eu
docker create --name ${containerName} --cpus 2 --memory ${MEMORY_LIMIT_BYTES} \\
  --pids-limit ${PIDS_LIMIT} --network bridge --volume ${volumeName}:/app:ro \\
  ${IMAGE} sh /app/run-remote-smoke.sh >/dev/null
`;
}

function inspectContainerScript(containerName) {
  return `set -eu
docker inspect ${containerName} --format '{{json .}}'
`;
}

async function startRemoteService(options, names) {
  const result = await runRemoteScript(
    options,
    `set -eu
docker commit ${names.containerName} ${names.serviceImageName} >/dev/null
docker volume create ${names.serviceVolumeName} >/dev/null
docker run --detach --name ${names.serviceContainerName} --cpus 2 \\
  --memory ${MEMORY_LIMIT_BYTES} --pids-limit ${PIDS_LIMIT} \\
  --publish 127.0.0.1::5190 --volume ${names.volumeName}:/app:ro \\
  --volume ${names.serviceVolumeName}:/runtime ${names.serviceImageName} \\
  sh -lc 'export PATH=/opt/node/bin:$PATH PYTHONPATH=/app/worker VJ_ENGINE_FFMPEG=/usr/bin/ffmpeg VJ_ENGINE_FFPROBE=/usr/bin/ffprobe FFMPEG_PATH=/usr/bin/ffmpeg VJ_ENGINE_PYTHON=/usr/bin/python3; exec python3 -m vj_engine server serve --data-dir /runtime/data --export-dir /runtime/exports --token-file /runtime/server-token --host 0.0.0.0 --port 5190 --allow-network --enable-ai-worker' >/dev/null
ready=0
attempt=0
while [ "$attempt" -lt 100 ]; do
  attempt=$((attempt + 1))
  if docker exec ${names.serviceContainerName} test -s /runtime/server-token >/dev/null 2>&1 && \\
     docker exec ${names.serviceContainerName} curl -fsS http://127.0.0.1:5190/health >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 0.2
done
test "$ready" = 1
remote_port="$(docker port ${names.serviceContainerName} 5190/tcp | awk -F: 'END {print $NF}')"
test -n "$remote_port"
token_base64="$(docker exec ${names.serviceContainerName} sh -c 'base64 /runtime/server-token | tr -d "\\n"')"
printf 'remote_port=%s\\n' "$remote_port"
printf 'token_base64=%s\\n' "$token_base64"
`,
    { timeoutMs: options.commandTimeoutMs },
  );
  const values = parseKeyValueOutput(result.stdout);
  const remotePort = number(values.remote_port);
  const token = Buffer.from(values.token_base64 ?? "", "base64")
    .toString("utf8")
    .trim();
  if (!Number.isInteger(remotePort) || remotePort < 1 || !token) {
    throw new Error("remote service did not expose transport metadata");
  }
  return { remotePort, token };
}

async function startSshTunnel(options, remotePort) {
  const localPort = await freeTcpPort();
  const baseArgs = buildRemoteSshArgs(options);
  const target = baseArgs.at(-3);
  const child = spawn(
    process.env.VJ_ENGINE_SSH_BIN || "ssh",
    [
      ...baseArgs.slice(0, -3),
      "-o",
      "ExitOnForwardFailure=yes",
      "-o",
      "ServerAliveInterval=15",
      "-N",
      "-L",
      `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`,
      target,
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = `${stderr}${chunk}`.slice(-16_384);
  });
  const tunnel = { child, localPort, stderr: () => stderr };
  try {
    await waitForTunnel(child, localPort, 15_000);
    return tunnel;
  } catch (error) {
    await stopSshTunnel(tunnel);
    throw error;
  }
}

async function stopSshTunnel(tunnel) {
  const child = tunnel?.child;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.once("close", resolve)),
    new Promise((resolve) => setTimeout(resolve, 2_000)),
  ]);
  if (child.exitCode === null && child.signalCode === null)
    child.kill("SIGKILL");
}

async function runCrossHostSmoke({ baseUrl, root, token }) {
  const sourcePath = path.join(root, "cross-host-upload.mp4");
  const bundlePath = path.join(root, "cross-host-bundle.zip");
  const backupPath = path.join(root, "cross-host-backup.sqlite3");
  const playerData = path.join(root, "cross-host-player");
  await runProcess(
    "/opt/homebrew/bin/ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=640x360:rate=30:duration=1.5",
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-y",
      sourcePath,
    ],
    { timeoutMs: 60_000 },
  );
  await fs.chmod(sourcePath, 0o600);
  const source = await fs.readFile(sourcePath);

  const health = await httpJson(baseUrl, "/health");
  const unauthorized = await httpJson(baseUrl, "/v1/status");
  const status = await httpJson(baseUrl, "/v1/status", { token });
  const upload = await httpJson(baseUrl, "/v1/uploads/cross-host-upload.mp4", {
    body: source,
    contentType: "video/mp4",
    method: "PUT",
    token,
  });
  const uploadJob = await waitForHttpJob(baseUrl, token, upload.payload.job.id);
  const discovery = await httpJson(baseUrl, "/v1/jobs/discovery", {
    json: {
      maxDownloads: 1,
      perQueryLimit: 1,
      providers: ["local-folder"],
      style: "techno+club",
      targetCount: 1,
    },
    method: "POST",
    token,
  });
  const discoveryJob = await waitForHttpJob(
    baseUrl,
    token,
    discovery.payload.job.id,
  );
  const exported = await httpJson(baseUrl, "/v1/jobs/export", {
    json: { limit: 1 },
    method: "POST",
    token,
  });
  const exportJob = await waitForHttpJob(
    baseUrl,
    token,
    exported.payload.job.id,
  );
  const bundle = await httpBytes(
    baseUrl,
    `/v1/exports/${encodeURIComponent(exportJob.metadata.artifact)}`,
    token,
  );
  await fs.writeFile(bundlePath, bundle.bytes, { mode: 0o600 });
  const backup = await httpJson(baseUrl, "/v1/backups", {
    json: {},
    method: "POST",
    token,
  });
  const backupBytes = await httpBytes(
    baseUrl,
    `/v1/backups/${encodeURIComponent(backup.payload.artifact)}`,
    token,
  );
  await fs.writeFile(backupPath, backupBytes.bytes, { mode: 0o600 });
  const ai = await httpJson(baseUrl, "/v1/jobs/ai", {
    json: {
      aspectRatio: "16:9",
      confirmedCost: true,
      mock: true,
      prompt: "Moving geometric party visuals with strong rhythm",
      seconds: 3,
      title: "Cross-host AI smoke",
      trackContext: { bpm: 120, title: "Cross-host transport" },
    },
    method: "POST",
    token,
  });
  const aiJob = await waitForHttpJob(baseUrl, token, ai.payload.job.id, 90_000);
  const workerEnv = {
    ...process.env,
    PYTHONPATH: path.join(ROOT, "worker"),
    VJ_ENGINE_FFMPEG: "/opt/homebrew/bin/ffmpeg",
    VJ_ENGINE_FFPROBE: "/opt/homebrew/bin/ffprobe",
  };
  const importedRun = await runProcess(
    "/opt/homebrew/bin/python3",
    ["-m", "vj_engine", "sync", "import", bundlePath, "--data-dir", playerData],
    { cwd: ROOT, env: workerEnv, timeoutMs: 60_000 },
  );
  const imported = JSON.parse(importedRun.stdout);
  const summaryRun = await runProcess(
    "/opt/homebrew/bin/python3",
    ["-m", "vj_engine", "curator", "offline-summary", "--data-dir", playerData],
    { cwd: ROOT, env: workerEnv, timeoutMs: 30_000 },
  );
  const summary = JSON.parse(summaryRun.stdout);
  const finalStatus = await httpJson(baseUrl, "/v1/status", { token });

  const report = {
    ok: false,
    transport: {
      healthStatus: health.status,
      sshTunnel: true,
      status: status.status,
      unauthorizedStatus: unauthorized.status,
    },
    upload: {
      bytes: source.length,
      jobStatus: uploadJob.status,
      status: upload.status,
    },
    discovery: {
      jobStatus: discoveryJob.status,
      status: discovery.status,
    },
    syncToMac: {
      bundleBytes: bundle.bytes.length,
      downloadStatus: bundle.status,
      importedCount: number(imported.imported_count),
      networkRequired: summary.network_required === true,
      readyCount: number(summary.ready_count),
    },
    backupToMac: {
      bytes: backupBytes.bytes.length,
      createStatus: backup.status,
      downloadStatus: backupBytes.status,
    },
    ai: {
      jobStatus: aiJob.status,
      mock: aiJob.result?.mock === true,
      providerId: aiJob.result?.providerId,
      status: ai.status,
    },
    security: {
      tokenLeaked: JSON.stringify(finalStatus.payload).includes(token),
    },
  };
  report.ok = Boolean(
    report.transport.healthStatus === 200 &&
    report.transport.unauthorizedStatus === 401 &&
    report.transport.status === 200 &&
    report.upload.status === 202 &&
    report.upload.jobStatus === "completed" &&
    report.discovery.status === 202 &&
    report.discovery.jobStatus === "completed" &&
    report.syncToMac.downloadStatus === 200 &&
    report.syncToMac.importedCount === 1 &&
    report.syncToMac.readyCount >= 1 &&
    !report.syncToMac.networkRequired &&
    report.backupToMac.createStatus === 201 &&
    report.backupToMac.downloadStatus === 200 &&
    report.backupToMac.bytes > 0 &&
    report.ai.status === 202 &&
    report.ai.jobStatus === "completed" &&
    report.ai.mock &&
    report.ai.providerId === "ai-google" &&
    !report.security.tokenLeaked,
  );
  return report;
}

async function httpJson(baseUrl, requestPath, options = {}) {
  const headers = {};
  let body = options.body;
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.json !== undefined) {
    headers["content-type"] = "application/json";
    body = Buffer.from(JSON.stringify(options.json));
  } else if (options.contentType) {
    headers["content-type"] = options.contentType;
  }
  const response = await fetch(`${baseUrl}${requestPath}`, {
    body,
    headers,
    method: options.method ?? "GET",
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  return { payload: text ? JSON.parse(text) : {}, status: response.status };
}

async function httpBytes(baseUrl, requestPath, token) {
  const response = await fetch(`${baseUrl}${requestPath}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  });
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    status: response.status,
  };
}

async function waitForHttpJob(baseUrl, token, jobId, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await httpJson(baseUrl, `/v1/jobs/${jobId}`, { token });
    const job = response.payload.job;
    if (
      ["completed", "failed", "cancelled", "interrupted"].includes(job.status)
    ) {
      return job;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("cross-host job timed out");
}

async function freeTcpPort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function waitForTunnel(child, port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error("SSH tunnel exited before readiness");
    }
    if (await tcpConnects(port)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("SSH tunnel timed out");
}

function tcpConnects(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(500);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    const failed = () => {
      socket.destroy();
      resolve(false);
    };
    socket.once("error", failed);
    socket.once("timeout", failed);
  });
}

async function cleanupRemote(
  options,
  containerName,
  volumeName,
  imagePreexisting,
  service,
) {
  try {
    const result = await runRemoteScript(
      options,
      `set -u
docker rm -f ${service.serviceContainerName} >/dev/null 2>&1 || true
docker rm -f ${containerName} >/dev/null 2>&1 || true
docker volume rm -f ${service.serviceVolumeName} >/dev/null 2>&1 || true
docker volume rm -f ${volumeName} >/dev/null 2>&1 || true
docker image rm -f ${service.serviceImageName} >/dev/null 2>&1 || true
${imagePreexisting ? ":" : `docker image rm ${IMAGE} >/dev/null 2>&1 || true`}
docker inspect ${service.serviceContainerName} >/dev/null 2>&1 && service_exists=1 || service_exists=0
docker inspect ${containerName} >/dev/null 2>&1 && container_exists=1 || container_exists=0
docker volume inspect ${service.serviceVolumeName} >/dev/null 2>&1 && service_volume_exists=1 || service_volume_exists=0
docker volume inspect ${volumeName} >/dev/null 2>&1 && volume_exists=1 || volume_exists=0
docker image inspect ${service.serviceImageName} >/dev/null 2>&1 && service_image_exists=1 || service_image_exists=0
printf 'service_exists=%s\\n' "$service_exists"
printf 'container_exists=%s\\n' "$container_exists"
printf 'service_volume_exists=%s\\n' "$service_volume_exists"
printf 'volume_exists=%s\\n' "$volume_exists"
printf 'service_image_exists=%s\\n' "$service_image_exists"
printf 'docker_free_kb=%s\\n' "$(df -Pk /var/lib/docker | awk 'END {print $4 + 0}')"
`,
      { timeoutMs: options.commandTimeoutMs },
    );
    const values = parseKeyValueOutput(result.stdout);
    return {
      containerExists: values.container_exists === "1",
      dockerFreeKbAfter: number(values.docker_free_kb),
      ok:
        values.container_exists === "0" &&
        values.service_exists === "0" &&
        values.service_image_exists === "0" &&
        values.service_volume_exists === "0" &&
        values.volume_exists === "0",
      serviceContainerExists: values.service_exists === "1",
      serviceImageExists: values.service_image_exists === "1",
      serviceVolumeExists: values.service_volume_exists === "1",
      volumeExists: values.volume_exists === "1",
    };
  } catch {
    return { containerExists: null, ok: false, volumeExists: null };
  }
}

function publicHostReport(values) {
  return {
    arch: values.docker_arch ?? "unknown",
    cpuCount: number(values.docker_cpus),
    dockerFreeKbBefore: number(values.docker_free_kb),
    dockerVersion: values.docker_version ?? "missing",
    fingerprint: values.host_fingerprint ?? "missing",
    memoryBytes: number(values.docker_memory_bytes),
  };
}

function publicToolchainReport(values) {
  return {
    ffmpeg: values.ffmpeg === "1",
    ffprobe: values.ffprobe === "1",
    nodeVersion: values.node_version ?? "missing",
    pnpmVersion: values.pnpm_version ?? "missing",
    pythonVersion: values.python_version ?? "missing",
    ytDlp: values.yt_dlp === "1",
  };
}

function remoteRunPassed(report, containerExitCode) {
  return Boolean(
    containerExitCode === 0 &&
    report.smoke?.ok === true &&
    report.toolchain?.pythonVersion.startsWith("3.12.") &&
    report.toolchain?.nodeVersion.startsWith("24.18.") &&
    report.toolchain?.pnpmVersion === "10.20.0" &&
    report.toolchain?.ffmpeg &&
    report.toolchain?.ffprobe &&
    report.toolchain?.ytDlp &&
    report.container?.exitCode === 0 &&
    report.container?.memoryLimitBytes === MEMORY_LIMIT_BYTES &&
    report.container?.nanoCpus === NANO_CPUS &&
    report.container?.pidsLimit === PIDS_LIMIT &&
    !report.container?.oomKilled &&
    !report.container?.running,
  );
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const REMOTE_SMOKE_SCRIPT = `#!/bin/sh
set -eu
export DEBIAN_FRONTEND=noninteractive
setup_log=/tmp/vj-engine-setup.log
on_exit() {
  code=$?
  if [ "$code" -ne 0 ]; then
    printf 'remote setup or smoke failed\\n' >&2
    tail -n 20 "$setup_log" >&2 2>/dev/null || true
  fi
  exit "$code"
}
trap on_exit EXIT
apt-get update >"$setup_log" 2>&1
apt-get install -y --no-install-recommends ca-certificates curl ffmpeg python3 xz-utils yt-dlp >>"$setup_log" 2>&1
node_version=24.18.0
node_archive="node-v$node_version-linux-x64.tar.xz"
cd /tmp
curl -fsSLO "https://nodejs.org/dist/v$node_version/$node_archive" >>"$setup_log" 2>&1
curl -fsSLO "https://nodejs.org/dist/v$node_version/SHASUMS256.txt" >>"$setup_log" 2>&1
grep " $node_archive$" SHASUMS256.txt | sha256sum -c - >>"$setup_log" 2>&1
mkdir -p /opt/node
tar -xJf "$node_archive" --strip-components=1 -C /opt/node >>"$setup_log" 2>&1
export PATH="/opt/node/bin:$PATH"
npm install -g pnpm@10.20.0 >>"$setup_log" 2>&1
export PYTHONPATH=/app/worker
export VJ_ENGINE_FFMPEG=/usr/bin/ffmpeg
export VJ_ENGINE_FFPROBE=/usr/bin/ffprobe
export FFMPEG_PATH=/usr/bin/ffmpeg
export VJ_ENGINE_PYTHON=/usr/bin/python3
printf '__VJ_REMOTE_TOOLCHAIN_START__\\n'
printf 'python_version=%s\\n' "$(python3 --version 2>&1 | awk '{print $2}')"
printf 'node_version=%s\\n' "$(node --version | sed 's/^v//')"
printf 'pnpm_version=%s\\n' "$(pnpm --version)"
printf 'ffmpeg=%s\\n' "$(command -v ffmpeg >/dev/null 2>&1 && printf 1 || printf 0)"
printf 'ffprobe=%s\\n' "$(command -v ffprobe >/dev/null 2>&1 && printf 1 || printf 0)"
printf 'yt_dlp=%s\\n' "$(command -v yt-dlp >/dev/null 2>&1 && printf 1 || printf 0)"
printf '__VJ_REMOTE_TOOLCHAIN_END__\\n'
python3 -m vj_engine server smoke --report-json /tmp/vj-report.json >/tmp/vj-smoke.stdout
printf '__VJ_REMOTE_REPORT_START__\\n'
cat /tmp/vj-report.json
printf '\\n__VJ_REMOTE_REPORT_END__\\n'
trap - EXIT
`;

await main();
