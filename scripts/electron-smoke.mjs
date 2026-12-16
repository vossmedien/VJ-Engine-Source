import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { electronLaunchArgs, run } from "./run-command.mjs";
import { envPositiveInt } from "./process-guard.mjs";

const mode = process.argv[2] ?? "app";
const smokeDataDir = await fs.mkdtemp(
  path.join(os.tmpdir(), "vj-electron-smoke-"),
);
const smokeTimeoutMs = envPositiveInt(
  "VJ_ENGINE_ELECTRON_SMOKE_TIMEOUT_MS",
  90_000,
);
const smokeRssLimitMb = envPositiveInt("VJ_ENGINE_SMOKE_RSS_LIMIT_MB", 4096);
const modeEnv = {
  app: {},
  output: { VJ_ENGINE_SMOKE_OUTPUT: "1" },
  remote: { VJ_ENGINE_SMOKE_REMOTE: "1" },
  library: { VJ_ENGINE_SMOKE_LIBRARY: "1" },
  hardening: { VJ_ENGINE_SMOKE_HARDENING: "1" },
};

if (!modeEnv[mode]) {
  throw new Error(`Unknown Electron smoke mode: ${mode}`);
}

await run("pnpm", ["build:runtime"]);

try {
  await run("pnpm", electronLaunchArgs(), {
    env: {
      VJ_ENGINE_DATA_DIR: smokeDataDir,
      VJ_ENGINE_REMOTE_DEBUGGING_PORT: "",
      VJ_ENGINE_REMOTE_BIND_HOST: "127.0.0.1",
      VJ_ENGINE_REMOTE_PORT: "0",
      VJ_ENGINE_SMOKE: "1",
      ...modeEnv[mode],
    },
    killTreeOnAbort: true,
    rssLimitMb: smokeRssLimitMb,
    timeoutMs: smokeTimeoutMs,
  });
} finally {
  await fs.rm(smokeDataDir, { force: true, recursive: true });
}
