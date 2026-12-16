import fs from "node:fs/promises";
import path from "node:path";
import { root, run } from "./run-command.mjs";

const outputRoot = path.join(root, "build", "native");
const outputPath = path.join(outputRoot, "vj-shazamkit-helper");
const sourcePath = path.join(
  root,
  "native",
  "shazamkit-helper",
  "ShazamKitHelper.swift",
);
const entitlementsPath = path.join(root, "build", "entitlements.mac.plist");
const defaultBundleId = "de.vossmedien.vjengine";

await loadEnvLocal();

await fs.mkdir(outputRoot, { recursive: true });
await run("xcrun", [
  "swiftc",
  "-parse-as-library",
  "-O",
  "-target",
  "arm64-apple-macosx13.0",
  "-framework",
  "AVFoundation",
  "-framework",
  "Foundation",
  "-framework",
  "ShazamKit",
  "-o",
  outputPath,
  sourcePath,
]);

const signingIdentity = shazamKitSigningIdentity();

if (signingIdentity) {
  await run("codesign", [
    "--force",
    "--options",
    "runtime",
    "--timestamp=none",
    "--identifier",
    process.env.SHAZAMKIT_BUNDLE_ID || defaultBundleId,
    "--entitlements",
    entitlementsPath,
    "-s",
    signingIdentity,
    outputPath,
  ]);
}

console.log(
  JSON.stringify(
    {
      bundleId: process.env.SHAZAMKIT_BUNDLE_ID || defaultBundleId,
      ok: true,
      outputPath,
      signed: Boolean(signingIdentity),
      sourcePath,
    },
    null,
    2,
  ),
);

function shazamKitSigningIdentity() {
  return (
    process.env.SHAZAMKIT_SIGNING_IDENTITY ||
    process.env.VJ_ENGINE_MAC_SIGN_IDENTITY ||
    ""
  ).trim();
}

async function loadEnvLocal() {
  const envPath = path.join(root, ".env.local");
  let content = "";

  try {
    content = await fs.readFile(envPath, "utf-8");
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
