import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

export function loadEnvLocal(projectRoot = root) {
  const loadedKeys = [];

  for (const envPath of envLocalCandidates(projectRoot)) {
    if (!fs.existsSync(envPath)) {
      continue;
    }

    loadedKeys.push(...loadEnvFile(envPath));
  }

  return loadedKeys;
}

function envLocalCandidates(projectRoot) {
  return uniquePaths(
    [
      process.env.VJ_ENGINE_ENV_FILE,
      path.join(projectRoot, ".env.local"),
      path.join(process.cwd(), ".env.local"),
    ].filter(Boolean),
  );
}

function loadEnvFile(envPath) {
  const loadedKeys = [];
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/u);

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

function uniquePaths(paths) {
  return [...new Set(paths.map((item) => path.resolve(item)))];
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

  const key = trimmed.slice(0, separator).trim();
  const rawValue = trimmed.slice(separator + 1).trim();

  if (!/^[A-Z0-9_]+$/i.test(key)) {
    return null;
  }

  return { key, value: unquote(rawValue) };
}

function unquote(value) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  return value;
}
