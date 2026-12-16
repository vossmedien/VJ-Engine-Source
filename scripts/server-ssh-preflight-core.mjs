const MIN_DISK_KB = 10 * 1024 * 1024;

export function buildSshArgs({ identity, port, target }) {
  const args = [
    "-o",
    "BatchMode=yes",
    "-o",
    "PasswordAuthentication=no",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ConnectTimeout=8",
  ];

  if (identity) {
    args.push("-i", identity, "-o", "IdentitiesOnly=yes");
  }
  if (port !== 22) {
    args.push("-p", String(port));
  }

  return [...args, target, "sh", "-s"];
}

export function parseProbeOutput(stdout) {
  const values = {};

  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    const separator = line.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (PROBE_KEYS.has(key)) {
      values[key] = value;
    }
  }

  return {
    arch: values.arch ?? "unknown",
    diskAvailableKb: finiteNumber(values.disk_available_kb),
    ffmpeg: values.ffmpeg === "1",
    ffprobe: values.ffprobe === "1",
    homeWritable: values.home_writable === "1",
    nodeVersion: cleanVersion(values.node_version),
    os: values.os ?? "unknown",
    pnpmVersion: cleanVersion(values.pnpm_version),
    pythonVersion: cleanVersion(values.python_version),
    serviceManager: values.service_manager ?? "none",
    version: finiteNumber(values.vj_preflight_version),
    ytDlp: values.yt_dlp === "1",
  };
}

export function evaluateServerProbe(probe) {
  const checks = [
    check("protocol", probe.version === 1, probe.version, "1"),
    check(
      "operating-system",
      ["Darwin", "Linux"].includes(probe.os),
      probe.os,
      "Darwin or Linux",
    ),
    check(
      "python",
      versionAtLeast(probe.pythonVersion, [3, 12, 0]),
      probe.pythonVersion,
      ">=3.12.0",
    ),
    check(
      "node",
      versionAtLeast(probe.nodeVersion, [24, 15, 0]),
      probe.nodeVersion,
      ">=24.15.0",
    ),
    check(
      "pnpm",
      versionAtLeast(probe.pnpmVersion, [10, 20, 0]),
      probe.pnpmVersion,
      ">=10.20.0",
    ),
    check("ffmpeg", probe.ffmpeg, probe.ffmpeg, "available"),
    check("ffprobe", probe.ffprobe, probe.ffprobe, "available"),
    check("yt-dlp", probe.ytDlp, probe.ytDlp, "available"),
    check(
      "service-manager",
      ["launchd", "systemd"].includes(probe.serviceManager),
      probe.serviceManager,
      "launchd or systemd",
    ),
    check("home-writable", probe.homeWritable, probe.homeWritable, "writable"),
    check(
      "disk-space",
      probe.diskAvailableKb >= MIN_DISK_KB,
      probe.diskAvailableKb,
      `>=${MIN_DISK_KB} KB`,
    ),
  ];

  return {
    checks,
    ok: checks.every((item) => item.ok),
  };
}

export function classifySshFailure(stderr, timedOut = false) {
  const text = String(stderr ?? "").toLowerCase();
  if (timedOut || text.includes("operation timed out")) {
    return "ssh-timeout";
  }
  if (text.includes("host key verification failed")) {
    return "ssh-host-key-unverified";
  }
  if (text.includes("permission denied")) {
    return "ssh-authentication-failed";
  }
  if (
    text.includes("could not resolve hostname") ||
    text.includes("connection refused") ||
    text.includes("no route to host") ||
    text.includes("network is unreachable")
  ) {
    return "ssh-host-unreachable";
  }
  return "ssh-command-failed";
}

function check(id, ok, actual, required) {
  return { actual, id, ok: Boolean(ok), required };
}

function cleanVersion(value) {
  const match = String(value ?? "").match(/\d+(?:\.\d+){0,2}/);
  return match?.[0] ?? "missing";
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function versionAtLeast(value, minimum) {
  const parts = String(value ?? "")
    .split(".")
    .map((part) => Number.parseInt(part, 10));
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) {
    return false;
  }

  for (let index = 0; index < minimum.length; index += 1) {
    const current = parts[index] ?? 0;
    if (current !== minimum[index]) {
      return current > minimum[index];
    }
  }
  return true;
}

const PROBE_KEYS = new Set([
  "arch",
  "disk_available_kb",
  "ffmpeg",
  "ffprobe",
  "home_writable",
  "node_version",
  "os",
  "pnpm_version",
  "python_version",
  "service_manager",
  "vj_preflight_version",
  "yt_dlp",
]);
