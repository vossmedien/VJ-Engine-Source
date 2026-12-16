#!/usr/bin/env node
import path from "node:path";
import { build } from "vite";

const outDir = readOutDir(process.argv.slice(2));

await build({
  build: {
    emptyOutDir: false,
    lib: {
      entry: path.resolve("electron/preload.ts"),
      fileName: () => "preload.js",
      formats: ["cjs"],
    },
    minify: false,
    outDir,
    rollupOptions: {
      external: ["electron"],
      output: {
        exports: "named",
        inlineDynamicImports: true,
      },
    },
    sourcemap: false,
    target: "node20",
  },
  configFile: false,
  logLevel: "warn",
  publicDir: false,
});

function readOutDir(argv) {
  const index = argv.indexOf("--out-dir");
  const value = index >= 0 ? argv[index + 1] : "dist-electron";
  if (!value || value.startsWith("--")) {
    throw new Error("--out-dir requires a directory path");
  }
  return path.resolve(value);
}
