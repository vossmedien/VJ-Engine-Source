import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeDelayedAiMockFfmpeg } from "./iphone-smoke-ffmpeg.mjs";

const temporaryRoots = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => fs.rm(root, { force: true, recursive: true })),
  );
});

describe("physical iPhone AI mock FFmpeg wrapper", () => {
  it("delegates non-AI FFmpeg arguments unchanged", async () => {
    const fixture = await createFixture();
    const result = await execFileResult(fixture.wrapper, [
      "-hide_banner",
      "upload.mp4",
    ]);

    expect(result).toEqual({
      code: 0,
      stdout: '["-hide_banner","upload.mp4"]\n',
    });
  }, 15_000);

  it("holds only the AI mock render until cancellation", async () => {
    const fixture = await createFixture();
    const child = spawn(
      fixture.wrapper,
      ["-i", "testsrc2=size=1280x720:rate=30:duration=10"],
      { stdio: "ignore" },
    );

    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(child.exitCode).toBeNull();
    const closePromise = new Promise((resolve) =>
      child.once("close", (code, signal) => resolve({ code, signal })),
    );
    child.kill("SIGTERM");

    const close = await closePromise;
    expect(
      close.code === 143 || (close.code === null && close.signal === "SIGTERM"),
    ).toBe(true);
  });
});

async function createFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vj-iphone-ffmpeg-"));
  temporaryRoots.push(root);
  const delegate = path.join(root, "delegate.mjs");
  const wrapper = path.join(root, "wrapper.mjs");
  await fs.writeFile(
    delegate,
    "#!/usr/bin/env node\nconsole.log(JSON.stringify(process.argv.slice(2)));\n",
    { mode: 0o700 },
  );
  await fs.chmod(delegate, 0o700);
  await writeDelayedAiMockFfmpeg(wrapper, { nativeFfmpeg: delegate });
  return { delegate, wrapper };
}

function execFileResult(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, (error, stdout) => {
      if (error) {
        reject(error);
        return;
      }

      resolve({ code: 0, stdout });
    });
  });
}
