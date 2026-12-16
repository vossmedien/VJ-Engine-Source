import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SystemAudioHelperController } from "./systemAudioHelper";

describe("SystemAudioHelperController", () => {
  const controllers: SystemAudioHelperController[] = [];

  afterEach(() => {
    for (const controller of controllers) {
      controller.stop();
    }
    controllers.length = 0;
  });

  it("restarts a ready helper when no startup frames arrive", async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-audio-"));
    const markerPath = path.join(tempRoot, "starts.log");
    const helperPath = writeFakeHelper(tempRoot, markerPath, {
      emitFrames: false,
      energy: 0,
    });
    const controller = createController(helperPath);
    controllers.push(controller);

    try {
      await expect(controller.start()).resolves.toMatchObject({ ok: true });
      await waitForStartCount(markerPath, 2);
    } finally {
      fs.rmSync(tempRoot, { force: true, recursive: true });
    }
  }, 10_000);

  it("does not restart when startup frames are valid but silent", async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vj-audio-"));
    const markerPath = path.join(tempRoot, "starts.log");
    const helperPath = writeFakeHelper(tempRoot, markerPath, { energy: 0 });
    const controller = createController(helperPath);
    controllers.push(controller);

    try {
      await expect(controller.start()).resolves.toMatchObject({ ok: true });
      await new Promise((resolve) => setTimeout(resolve, 160));

      expect(readStartCount(markerPath)).toBe(1);
    } finally {
      fs.rmSync(tempRoot, { force: true, recursive: true });
    }
  }, 10_000);
});

function createController(helperPath: string): SystemAudioHelperController {
  return new SystemAudioHelperController({
    maxStartupRestarts: 1,
    onError: () => undefined,
    onFrame: () => undefined,
    resolveHelperPath: () => helperPath,
    startupNoSignalMs: 60,
  });
}

function writeFakeHelper(
  tempRoot: string,
  markerPath: string,
  { energy, emitFrames = true }: { energy: number; emitFrames?: boolean },
): string {
  const helperPath = path.join(tempRoot, "fake-helper.mjs");
  const script = [
    "#!/usr/bin/env node",
    'import fs from "node:fs";',
    "const marker = process.env.VJ_TEST_AUDIO_MARKER;",
    'fs.appendFileSync(marker, "start\\n");',
    'console.log(JSON.stringify({ type: "ready" }));',
    ...(emitFrames
      ? [
          "setInterval(() => {",
          `  console.log(JSON.stringify({ type: "frame", energy: ${energy}, ` +
            `bands: { low: ${energy}, mid: 0, high: 0 } }));`,
          "}, 10);",
        ]
      : ["setInterval(() => {}, 1000);"]),
    'process.on("SIGTERM", () => process.exit(0));',
    'process.on("SIGINT", () => process.exit(0));',
  ].join("\n");

  fs.writeFileSync(helperPath, script, { mode: 0o755 });
  process.env.VJ_TEST_AUDIO_MARKER = markerPath;
  return helperPath;
}

async function waitForStartCount(
  markerPath: string,
  expectedCount: number,
): Promise<void> {
  const deadline = Date.now() + 5000;

  while (Date.now() < deadline) {
    if (readStartCount(markerPath) >= expectedCount) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  throw new Error(`Expected ${expectedCount} helper starts.`);
}

function readStartCount(markerPath: string): number {
  if (!fs.existsSync(markerPath)) {
    return 0;
  }

  return fs.readFileSync(markerPath, "utf8").split("\n").filter(Boolean).length;
}
