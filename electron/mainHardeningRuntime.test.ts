// @vitest-environment node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MainHardeningRuntime } from "./mainHardeningRuntime";
import { createInitialPlayerState, type PlayerState } from "./playerState";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots) fs.rmSync(root, { force: true, recursive: true });
  roots.length = 0;
});

describe("MainHardeningRuntime", () => {
  it("returns immediately and publishes the incremental cache result later", async () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-hardening-runtime-"),
    );
    roots.push(root);
    const paths = {
      cache: path.join(root, "cache"),
      logs: path.join(root, "logs"),
      root,
      temp: path.join(root, "temp"),
    };
    for (const directory of Object.values(paths)) {
      fs.mkdirSync(directory, { recursive: true });
    }
    fs.writeFileSync(path.join(paths.cache, "one.bin"), "1234");
    let state: PlayerState = createInitialPlayerState([]);
    const broadcast = vi.fn();
    const runtime = new MainHardeningRuntime({
      broadcast,
      getPlayerState: () => state,
      getRemoteStatus: () => null,
      getRuntimePaths: () => paths,
      setPlayerState: (next) => {
        state = next;
      },
    });

    runtime.refresh("test");
    expect(state.hardening.health.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "cache-scan-pending" }),
      ]),
    );
    expect(broadcast).toHaveBeenCalledTimes(1);

    await waitFor(() => broadcast.mock.calls.length === 2);
    expect(state.hardening.health).toMatchObject({
      cacheBytes: 4,
      cacheFiles: 1,
    });
    expect(
      state.hardening.health.issues.some(
        (issue) => issue.id === "cache-scan-pending",
      ),
    ).toBe(false);
    runtime.stop();
  });
});

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 500;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("timed out waiting for async hardening scan");
}
