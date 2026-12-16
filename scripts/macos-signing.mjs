import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function resolveMacSigningIdentity(env = process.env) {
  const configured = env.VJ_ENGINE_MAC_SIGN_IDENTITY?.trim();
  if (configured) return configured;
  const { stdout } = await execFileAsync("security", [
    "find-identity",
    "-v",
    "-p",
    "codesigning",
  ]);
  const identities = parseDeveloperIdApplicationIdentities(stdout);
  if (identities.length === 1) return identities[0];
  if (identities.length === 0) {
    throw new Error("No valid Developer ID Application identity is installed.");
  }
  throw new Error(
    "Multiple Developer ID identities found; set VJ_ENGINE_MAC_SIGN_IDENTITY.",
  );
}

export function parseDeveloperIdApplicationIdentities(output) {
  return [...output.matchAll(/"(Developer ID Application: [^"]+)"/gu)].map(
    (match) => match[1],
  );
}

export function macosSignOptions(identity, entitlementsPath) {
  return {
    identity,
    // These data packs are sealed by the Electron framework signature. Avoid
    // issuing a separate timestamped code signature for each translation.
    ignore(filePath) {
      return /\/Electron Framework\.framework\/Versions\/A\/Resources\/[\w-]+\.lproj\/locale\.pak$/u.test(
        filePath,
      );
    },
    optionsForFile(filePath) {
      if (
        filePath.endsWith(".app") ||
        path.basename(filePath) === "vj-shazamkit-helper"
      ) {
        return { entitlements: entitlementsPath, hardenedRuntime: true };
      }
      return undefined;
    },
    strictVerify: true,
  };
}

export function includePackagedWorkerPath(source) {
  const segments = source.split(path.sep);
  const basename = path.basename(source);
  return !(
    segments.some((segment) =>
      ["__pycache__", ".pytest_cache", "tests", "test"].includes(segment),
    ) ||
    path.extname(source) === ".pyc" ||
    /^test_.+\.py$/u.test(basename) ||
    /_test\.py$/u.test(basename)
  );
}
