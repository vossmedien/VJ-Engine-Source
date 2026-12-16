import fs from "node:fs/promises";
import path from "node:path";
import { root, run } from "./run-command.mjs";

if (process.platform !== "darwin") {
  console.log(JSON.stringify({ ok: true, skipped: "non-darwin" }));
  process.exit(0);
}

const outputRoot = path.join(root, "build", "native");
const outputPath = path.join(outputRoot, "vj-native-output-helper");
const sourcePath = path.join(
  root,
  "native",
  "native-output-helper",
  "NativeOutputHelper.swift",
);

await fs.mkdir(outputRoot, { recursive: true });
await run("xcrun", [
  "swiftc",
  "-parse-as-library",
  "-swift-version",
  "5",
  "-O",
  "-target",
  "arm64-apple-macosx14.0",
  "-framework",
  "AppKit",
  "-framework",
  "AVFoundation",
  "-framework",
  "CoreMedia",
  "-framework",
  "QuartzCore",
  "-o",
  outputPath,
  sourcePath,
]);

console.log(
  JSON.stringify(
    {
      ok: true,
      outputPath,
      sourcePath,
    },
    null,
    2,
  ),
);
