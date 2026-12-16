import fs from "node:fs/promises";
import { resolveNativeCommand } from "./native-tool-command.mjs";
import { writePrivateFile } from "./network-smoke-helpers.mjs";

export async function writeDelayedAiMockFfmpeg(
  filePath,
  { nativeFfmpeg = resolveNativeCommand("ffmpeg") } = {},
) {
  await writePrivateFile(filePath, delayedAiMockFfmpegSource(nativeFfmpeg));
  await fs.chmod(filePath, 0o700);
}

export function delayedAiMockFfmpegSource(nativeFfmpeg) {
  return `#!/usr/bin/env node
import { spawn } from "node:child_process";
const args = process.argv.slice(2);
const isAiMock = args.some((value) => value.includes("testsrc2=size=1280x720"));
if (isAiMock) {
  const timer = setTimeout(() => process.exit(70), 120_000);
  const stop = () => {
    clearTimeout(timer);
    process.exit(143);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
} else {
  const child = spawn(${JSON.stringify(nativeFfmpeg)}, args, { stdio: "inherit" });
  process.once("SIGINT", () => child.kill("SIGINT"));
  process.once("SIGTERM", () => child.kill("SIGTERM"));
  child.once("error", () => process.exit(1));
  child.once("close", (code) => process.exit(code ?? 1));
}
`;
}
