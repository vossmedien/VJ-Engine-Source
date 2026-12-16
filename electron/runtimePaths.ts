import fs from "node:fs";
import path from "node:path";

export type RuntimePaths = {
  root: string;
  cache: string;
  logs: string;
  temp: string;
};

export function ensureRuntimePaths(userDataPath: string): RuntimePaths {
  const root = resolveRuntimeRoot(userDataPath);
  const paths = {
    root,
    cache: path.join(root, "cache"),
    logs: path.join(root, "logs"),
    temp: path.join(root, "temp"),
  };

  for (const runtimePath of Object.values(paths)) {
    fs.mkdirSync(runtimePath, { recursive: true });
  }

  preventMediaIndexing(paths.root);
  preventMediaIndexing(paths.cache);

  return paths;
}

function preventMediaIndexing(directory: string): void {
  const markerPath = path.join(directory, ".metadata_never_index");

  try {
    if (!fs.existsSync(markerPath)) {
      fs.writeFileSync(markerPath, "");
    }
  } catch {
    // Runtime access must not fail because macOS indexing could not be disabled.
  }
}

function resolveRuntimeRoot(userDataPath: string): string {
  const configuredRoot = process.env.VJ_ENGINE_DATA_DIR;

  if (configuredRoot) {
    return path.resolve(configuredRoot);
  }

  return path.join(userDataPath, "runtime");
}
