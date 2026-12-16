import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export async function readIphoneLockState(
  deviceName,
  { runCommand, temporaryRoot = os.tmpdir() },
) {
  if (typeof runCommand !== "function") {
    throw new TypeError("readIphoneLockState requires runCommand");
  }

  const stage = await fs.mkdtemp(
    path.join(temporaryRoot, "vj-iphone-lock-state-"),
  );
  const outputPath = path.join(stage, "lock-state.json");

  try {
    await runCommand("xcrun", [
      "devicectl",
      "device",
      "info",
      "lockState",
      "--device",
      deviceName,
      "--json-output",
      outputPath,
      "--quiet",
    ]);
    const payload = JSON.parse(await fs.readFile(outputPath, "utf8"));
    return parseIphoneLockState(payload);
  } finally {
    await fs.rm(stage, { force: true, recursive: true });
  }
}

export function parseIphoneLockState(payload) {
  const result = record(payload?.result) ?? record(payload);
  const state = record(result?.deviceLockState) ?? result;

  if (typeof state?.passcodeRequired !== "boolean") {
    throw new Error("devicectl returned no iPhone lock state");
  }

  return {
    passcodeRequired: state.passcodeRequired,
    unlockedSinceBoot: state.unlockedSinceBoot === true,
  };
}

export function parsePhysicalIphoneDeviceStatus(deviceName, output) {
  const row = String(output ?? "")
    .split("\n")
    .find((line) => line.trim().startsWith(deviceName));
  const state =
    row?.match(/\s+(connected|available \(paired\)|unavailable)\s+/u)?.[1] ??
    "unavailable";
  const paired = state === "connected" || state === "available (paired)";

  return {
    available: paired,
    model: row?.match(/(iPhone.+)$/u)?.[1].trim() ?? "physical iPhone",
    name: deviceName,
    paired,
    reality: "physical",
  };
}

function record(value) {
  return value && typeof value === "object" ? value : null;
}
