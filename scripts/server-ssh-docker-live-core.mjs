import path from "node:path";

export const REMOTE_REPORT_START = "__VJ_REMOTE_REPORT_START__";
export const REMOTE_REPORT_END = "__VJ_REMOTE_REPORT_END__";
export const REMOTE_TOOLCHAIN_START = "__VJ_REMOTE_TOOLCHAIN_START__";
export const REMOTE_TOOLCHAIN_END = "__VJ_REMOTE_TOOLCHAIN_END__";

export function validateRemoteTarget(target) {
  const value = String(target ?? "");
  const hasControlCharacter = [...value].some(
    (character) => character.charCodeAt(0) < 32,
  );
  if (!value) throw new Error("ssh_target_required");
  if (/\s/.test(value) || hasControlCharacter || value.startsWith("-")) {
    throw new Error("invalid_ssh_target");
  }
  return value;
}

export function validateRemoteIdentity(identity) {
  if (!identity) return "";
  const value = path.resolve(identity);
  if (value.startsWith("-")) throw new Error("invalid_ssh_identity");
  return value;
}

export function buildRemoteSshArgs({ identity = "", port = 22, target }) {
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
  if (port !== 22) args.push("-p", String(port));
  return [...args, target, "sh", "-s"];
}

export function parseKeyValueOutput(output) {
  const values = {};
  for (const line of String(output ?? "").split(/\r?\n/)) {
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    if (!/^[a-z][a-z0-9_]*$/u.test(key)) continue;
    values[key] = line.slice(separator + 1).trim();
  }
  return values;
}

export function parseRemoteSmokeOutput(output) {
  return {
    report: parseMarkedJson(output, REMOTE_REPORT_START, REMOTE_REPORT_END),
    toolchain: parseKeyValueOutput(
      markedText(output, REMOTE_TOOLCHAIN_START, REMOTE_TOOLCHAIN_END),
    ),
  };
}

export function evaluateContainerInspection(payload) {
  const state = payload?.State ?? {};
  const hostConfig = payload?.HostConfig ?? {};
  return {
    exitCode: finiteNumber(state.ExitCode),
    memoryLimitBytes: finiteNumber(hostConfig.Memory),
    nanoCpus: finiteNumber(hostConfig.NanoCpus),
    oomKilled: state.OOMKilled === true,
    pidsLimit: finiteNumber(hostConfig.PidsLimit),
    running: state.Running === true,
  };
}

export function safeRemoteBlocker(stage, error) {
  const code = String(error?.code ?? "").toUpperCase();
  const message = String(error?.message ?? error ?? "").toLowerCase();
  if (code === "ENOENT") return `${stage}-command-missing`;
  if (message.includes("timed out") || code === "ETIMEDOUT") {
    return `${stage}-timeout`;
  }
  if (message.includes("ssh_target_required")) return "ssh-target-required";
  if (message.includes("invalid_ssh_target")) return "ssh-target-invalid";
  if (message.includes("identity")) return "ssh-identity-invalid";
  if (message.includes("remote report marker"))
    return `${stage}-report-missing`;
  return `${stage}-failed`;
}

export function safeRemoteDiagnostic(value) {
  return String(value ?? "")
    .replace(/https?:\/\/\S+/giu, "[url-redacted]")
    .replace(/\b(?:[a-z0-9_-]+\.)+[a-z]{2,}\b/giu, "[host-redacted]")
    .replace(/\/(?:[^\s/:]+\/){2,}[^\s:]*/gu, "[path-redacted]")
    .replace(/([?&](?:key|token|api_key)=)[^&\s"']+/giu, "$1[redacted]")
    .replace(
      /\b(token|api[_-]?key|secret|password)\s*[:=]\s*[^\s|]+/giu,
      "$1=[redacted]",
    )
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-8)
    .join(" | ")
    .slice(0, 800);
}

function parseMarkedJson(output, startMarker, endMarker) {
  const text = markedText(output, startMarker, endMarker);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("remote report marker contained invalid JSON");
  }
}

function markedText(output, startMarker, endMarker) {
  const text = String(output ?? "");
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker, start + startMarker.length);
  if (start < 0 || end < 0 || end <= start) {
    throw new Error("remote report marker missing");
  }
  return text.slice(start + startMarker.length, end).trim();
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}
