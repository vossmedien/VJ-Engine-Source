import fs from "node:fs";
import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { root } from "./run-command.mjs";

const helperFileName = "vj-shazamkit-helper";
const defaultHelperPath = path.join(root, "build", "native", helperFileName);

await loadEnvLocal();

const helperPath = resolveHelperPath();
const helperStatus = helperPath ? runHelperStatus(helperPath) : null;
const signature = helperPath ? inspectSignature(helperPath) : null;
const envStatus = shazamKitEnvStatus();
const checks = {
  appServiceReady: envStatus.appService === "configured",
  audioAuthorized: helperStatus?.authorizationStatus === "authorized",
  helperInstalled: Boolean(helperPath),
  macOS: process.platform === "darwin",
  nativeArm64: os.arch() === "arm64",
  signed: Boolean(signature?.signed),
};

const result = {
  ok:
    checks.macOS &&
    checks.nativeArm64 &&
    checks.helperInstalled &&
    checks.audioAuthorized &&
    checks.signed &&
    checks.appServiceReady,
  canAttemptLocalRecognition:
    checks.macOS &&
    checks.nativeArm64 &&
    checks.helperInstalled &&
    checks.audioAuthorized &&
    checks.signed &&
    envStatus.appService !== "not-configured",
  checks,
  env: envStatus,
  helper: {
    path: helperPath,
    status: helperStatus,
  },
  signature,
  nextSteps: nextSteps(checks, envStatus),
};

console.log(JSON.stringify(result, null, 2));

function resolveHelperPath() {
  const candidates = [
    process.env.SHAZAMKIT_HELPER_PATH || "",
    defaultHelperPath,
  ].filter(Boolean);

  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function shazamKitEnvStatus() {
  const appService = process.env.SHAZAMKIT_APP_SERVICE_ENABLED;

  return {
    appService:
      appService === "1"
        ? "configured"
        : appService === "0"
          ? "not-configured"
          : "unset",
    bundleIdConfigured: Boolean(process.env.SHAZAMKIT_BUNDLE_ID?.trim()),
    helperPathConfigured: Boolean(process.env.SHAZAMKIT_HELPER_PATH?.trim()),
    signingIdentityConfigured: Boolean(
      process.env.SHAZAMKIT_SIGNING_IDENTITY?.trim() ||
      process.env.VJ_ENGINE_MAC_SIGN_IDENTITY?.trim(),
    ),
  };
}

function runHelperStatus(helperPath) {
  const run = spawnSync(helperPath, ["--status"], {
    encoding: "utf8",
    timeout: 10_000,
  });
  const text = `${run.stdout || ""}\n${run.stderr || ""}`.trim();
  const line = text
    .split(/\r?\n/u)
    .map((entry) => entry.trim())
    .find(Boolean);

  if (!line) {
    return {
      error: run.error?.message || "empty_helper_status",
      exitCode: run.status,
    };
  }

  try {
    const parsed = JSON.parse(line);

    return {
      authorizationStatus: parsed.authorizationStatus ?? "unknown",
      available: Boolean(parsed.available),
      exitCode: run.status,
    };
  } catch {
    return {
      error: "invalid_helper_status",
      exitCode: run.status,
    };
  }
}

function inspectSignature(helperPath) {
  const run = spawnSync(
    "codesign",
    ["-dvvv", "--entitlements", ":-", helperPath],
    {
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  const text = `${run.stdout || ""}\n${run.stderr || ""}`;

  return {
    audioInputEntitlement: text.includes(
      "com.apple.security.device.audio-input",
    ),
    format: parseCodesignField(text, "Format"),
    identifier: parseCodesignField(text, "Identifier"),
    signed: run.status === 0,
    teamIdentifier: parseCodesignField(text, "TeamIdentifier"),
  };
}

function parseCodesignField(text, key) {
  const match = text.match(new RegExp(`^${key}=(.+)$`, "mu"));

  return match?.[1]?.trim() || null;
}

function nextSteps(checks, envStatus) {
  const steps = [];

  if (!checks.macOS) {
    steps.push("Run ShazamKit checks on macOS.");
  }

  if (!checks.nativeArm64) {
    steps.push("Use the native arm64 toolchain on this Apple Silicon Mac.");
  }

  if (!checks.helperInstalled) {
    steps.push("Run pnpm build:shazamkit-helper.");
  }

  if (!checks.signed) {
    steps.push("Set SHAZAMKIT_SIGNING_IDENTITY and rebuild the helper.");
  }

  if (!checks.audioAuthorized) {
    steps.push("Allow microphone access for the helper or terminal app.");
  }

  if (envStatus.appService !== "configured") {
    steps.push(
      "Enable ShazamKit for the bundle ID in Apple Developer, then set " +
        "SHAZAMKIT_APP_SERVICE_ENABLED=1.",
    );
  }

  return steps;
}

async function loadEnvLocal() {
  const envPath = path.join(root, ".env.local");
  let content = "";

  try {
    content = await fsPromises.readFile(envPath, "utf-8");
  } catch {
    return;
  }

  for (const line of content.split(/\r?\n/u)) {
    const parsed = parseEnvLine(line);

    if (parsed && !process.env[parsed.key]) {
      process.env[parsed.key] = parsed.value;
    }
  }
}

function parseEnvLine(line) {
  const trimmed = line.trim();

  if (!trimmed || trimmed.startsWith("#")) {
    return null;
  }

  const separator = trimmed.indexOf("=");

  if (separator <= 0) {
    return null;
  }

  return {
    key: trimmed.slice(0, separator).trim(),
    value: unquoteEnvValue(trimmed.slice(separator + 1).trim()),
  };
}

function unquoteEnvValue(value) {
  const quote = value[0];

  return quote && quote === value.at(-1) && ['"', "'"].includes(quote)
    ? value.slice(1, -1)
    : value;
}
