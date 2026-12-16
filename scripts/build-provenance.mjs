import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function createBuildProvenance({
  environment = process.env,
  now = () => new Date(),
  packageJson,
  projectRoot,
  runGit = defaultRunGit,
}) {
  const configuredSha = environment.VJ_ENGINE_BUILD_SHA?.trim();
  const headSha = await runGit(projectRoot, ["rev-parse", "HEAD"]);
  if (configuredSha && configuredSha !== headSha) {
    throw new Error(
      `Configured build SHA does not match HEAD: ${configuredSha} != ${headSha}`,
    );
  }
  const commitSha = headSha;
  const dirtyOutput = await runGit(projectRoot, [
    "status",
    "--porcelain",
    "--",
    ".",
    ":(exclude).inhouse-source",
  ]);
  const channel = normalizedChannel(
    environment.VJ_ENGINE_RELEASE_CHANNEL || "local",
  );
  const dirty = Boolean(dirtyOutput.trim());
  const shortSha = commitSha === "unknown" ? "unknown" : commitSha.slice(0, 12);

  return {
    buildId: `${packageJson.version}-${shortSha}-${channel}${dirty ? "-dirty" : ""}`,
    builtAt: now().toISOString(),
    channel,
    commitSha,
    dirty,
    product: packageJson.name,
    schemaVersion: 1,
    version: packageJson.version,
  };
}

export async function writeBuildProvenance(filePath, provenance) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(provenance, null, 2)}\n`, {
    mode: 0o644,
  });
}

async function defaultRunGit(projectRoot, args) {
  try {
    const { stdout } = await execFileAsync("git", args, { cwd: projectRoot });
    return stdout.trim();
  } catch {
    return "unknown";
  }
}

function normalizedChannel(value) {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/gu, "-");
  return normalized || "local";
}
