import fs from "node:fs";
import path from "node:path";

export function resolveProjectRoot(
  appPath: string,
  options: {
    configuredRoot?: string;
    isPackaged?: boolean;
    resourcesPath?: string;
  } = {},
): string {
  const configuredRoot =
    options.configuredRoot ?? process.env.VJ_ENGINE_PROJECT_ROOT;
  const resourcesPath = options.resourcesPath ?? process.resourcesPath;
  const packagedRoot =
    typeof resourcesPath === "string"
      ? path.join(resourcesPath, "app.asar.unpacked")
      : undefined;

  if (options.isPackaged) {
    return path.resolve(
      packagedRoot ?? path.join(appPath, "app.asar.unpacked"),
    );
  }

  const candidates = [
    configuredRoot,
    packagedRoot,
    appPath,
    path.join(appPath, ".."),
    path.resolve(__dirname, ".."),
    path.resolve(__dirname, "..", ".."),
  ];

  for (const candidate of candidates) {
    if (candidate && isProjectRoot(candidate)) {
      return path.resolve(candidate);
    }
  }

  return path.resolve(configuredRoot || appPath);
}

function isProjectRoot(candidate: string): boolean {
  return (
    fs.existsSync(path.join(candidate, "scripts", "run-python.sh")) &&
    fs.existsSync(path.join(candidate, "worker", "vj_engine"))
  );
}
