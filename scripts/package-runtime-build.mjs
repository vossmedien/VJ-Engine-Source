import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isForbiddenRuntimeEntry } from "./package-runtime-policy.mjs";

const defaultProjectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

export function packagedRuntimeBuildSteps(
  stageRoot,
  { nodeExecutable = process.execPath, projectRoot = defaultProjectRoot } = {},
) {
  return [
    {
      args: [
        path.join(projectRoot, "node_modules", "vite", "bin", "vite.js"),
        "build",
        "--mode",
        "production",
        "--outDir",
        path.join(stageRoot, "dist"),
      ],
      command: nodeExecutable,
    },
    {
      args: [
        path.join(projectRoot, "node_modules", "typescript", "bin", "tsc"),
        "-p",
        "electron/tsconfig.runtime.json",
        "--outDir",
        path.join(stageRoot, "dist-electron"),
      ],
      command: nodeExecutable,
    },
    {
      args: [
        path.join(projectRoot, "scripts", "build-electron-preload.mjs"),
        "--out-dir",
        path.join(stageRoot, "dist-electron"),
      ],
      command: nodeExecutable,
    },
  ];
}

export async function verifyRuntimeBuildOutput(
  outputRoot,
  { fsApi = fs } = {},
) {
  const files = await walkFiles(outputRoot, fsApi);
  const relativeFiles = files
    .map((filePath) =>
      path.relative(outputRoot, filePath).replaceAll(path.sep, "/"),
    )
    .sort();
  const forbidden = relativeFiles.filter(isForbiddenRuntimeEntry);
  if (forbidden.length) {
    throw new Error(
      `Forbidden Electron runtime build output: ${forbidden.join(", ")}`,
    );
  }
  for (const required of ["main.js", "preload.js"]) {
    if (!relativeFiles.includes(required)) {
      throw new Error(`Electron runtime build output is missing: ${required}`);
    }
  }
  const preloadSource = await fsApi.readFile(
    path.join(outputRoot, "preload.js"),
    "utf8",
  );
  if (/\brequire\(\s*["']\.\.?\//u.test(preloadSource)) {
    throw new Error("Electron preload must not contain relative require calls");
  }
  const unexpected = relativeFiles.filter((entry) => !entry.endsWith(".js"));
  if (unexpected.length) {
    throw new Error(
      `Unexpected Electron runtime build artifact: ${unexpected.join(", ")}`,
    );
  }
  return { files: relativeFiles, ok: true };
}

async function walkFiles(directory, fsApi) {
  const entries = await fsApi.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      files.push(...(await walkFiles(entryPath, fsApi)));
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      files.push(entryPath);
    }
  }
  return files;
}
