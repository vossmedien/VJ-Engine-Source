import fs from "node:fs";
import path from "node:path";

export function loadEnvLocal(
  projectRoot: string,
  userDataPath?: string,
  { allowProjectEnv = true }: { allowProjectEnv?: boolean } = {},
): string[] {
  const loadedKeys: string[] = [];

  for (const envPath of envLocalCandidates(
    projectRoot,
    userDataPath,
    allowProjectEnv,
  )) {
    if (!fs.existsSync(envPath)) {
      continue;
    }

    loadedKeys.push(...loadEnvFile(envPath));
  }

  return loadedKeys;
}

function envLocalCandidates(
  projectRoot: string,
  userDataPath?: string,
  allowProjectEnv = true,
): string[] {
  return uniquePaths(
    [
      process.env.VJ_ENGINE_ENV_FILE,
      userDataPath ? path.join(userDataPath, ".env.local") : undefined,
      allowProjectEnv ? path.join(projectRoot, ".env.local") : undefined,
    ].filter(Boolean) as string[],
  );
}

function loadEnvFile(envPath: string): string[] {
  const loadedKeys: string[] = [];
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);

  for (const line of lines) {
    const parsed = parseEnvLine(line);

    if (!parsed || process.env[parsed.key]) {
      continue;
    }

    process.env[parsed.key] = parsed.value;
    loadedKeys.push(parsed.key);
  }

  return loadedKeys;
}

function uniquePaths(paths: string[]): string[] {
  return [...new Set(paths.map((item) => path.resolve(item)))];
}

function parseEnvLine(line: string): { key: string; value: string } | null {
  const trimmed = line.trim();

  if (!trimmed || trimmed.startsWith("#")) {
    return null;
  }

  const separator = trimmed.indexOf("=");

  if (separator <= 0) {
    return null;
  }

  const key = trimmed.slice(0, separator).trim();
  const rawValue = trimmed.slice(separator + 1).trim();

  if (!/^[A-Z0-9_]+$/i.test(key)) {
    return null;
  }

  return { key, value: unquote(rawValue) };
}

function unquote(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  return value;
}
