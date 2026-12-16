import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function verifyMacBundleIdentity({
  appPath,
  expectedBundleId,
  expectedTeamIdentifier,
  expectedVersion,
  capture = captureCommand,
}) {
  const infoPlistPath = path.join(appPath, "Contents", "Info.plist");
  const executablePath = path.join(appPath, "Contents", "MacOS", "VJ Engine");
  const bundleId = await plistValue(
    capture,
    infoPlistPath,
    "CFBundleIdentifier",
  );
  const version = await plistValue(
    capture,
    infoPlistPath,
    "CFBundleShortVersionString",
  );
  const architectureOutput = await capture("lipo", ["-archs", executablePath]);
  const codesignOutput = await capture("codesign", [
    "-dv",
    "--verbose=4",
    appPath,
  ]);
  const architectures = architectureOutput.trim().split(/\s+/u).filter(Boolean);
  const teamIdentifier = parseCodesignField(codesignOutput, "TeamIdentifier");
  const identity = {
    architectures,
    bundleId,
    teamIdentifier,
    version,
  };

  if (
    bundleId !== expectedBundleId ||
    version !== expectedVersion ||
    architectures.length !== 1 ||
    architectures[0] !== "arm64" ||
    teamIdentifier !== expectedTeamIdentifier
  ) {
    throw new Error(
      `Packaged macOS identity mismatch: ${JSON.stringify(identity)}`,
    );
  }
  return identity;
}

function plistValue(capture, infoPlistPath, key) {
  return capture("plutil", [
    "-extract",
    key,
    "raw",
    "-o",
    "-",
    infoPlistPath,
  ]).then((value) => value.trim());
}

function parseCodesignField(output, key) {
  const match = output.match(new RegExp(`(?:^|\\n)${key}=([^\\n]+)`, "u"));
  return match?.[1]?.trim() ?? "";
}

async function captureCommand(command, args) {
  const { stderr, stdout } = await execFileAsync(command, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return `${stdout ?? ""}\n${stderr ?? ""}`;
}
