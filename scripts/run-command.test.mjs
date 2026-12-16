import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  releaseNodeInvocation,
  resolveReleasePnpmEntrypoint,
} from "./run-command.mjs";

const temporaryRoots = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => fs.rm(root, { force: true, recursive: true })),
  );
});

describe("release command execution", () => {
  it("pins Node child processes to the verified parent executable", () => {
    expect(
      releaseNodeInvocation(["scripts/child.mjs"], {
        actualVersion: "24.15.0",
        executable: "/opt/release-node/bin/node",
      }),
    ).toEqual({
      args: ["scripts/child.mjs"],
      command: "/opt/release-node/bin/node",
    });
  });

  it("fails closed instead of resolving an older PATH Node", () => {
    expect(() =>
      releaseNodeInvocation(["scripts/child.mjs"], {
        actualVersion: "22.23.1",
        executable: "/opt/homebrew/opt/node@22/bin/node",
      }),
    ).toThrow("requires Node.js 24.x >=24.15.0");
    expect(() =>
      releaseNodeInvocation([], {
        actualVersion: "24.15.0",
        executable: "node",
      }),
    ).toThrow("must be absolute");
  });

  it("resolves only the Corepack pnpm entrypoint bundled with release Node", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vj-pnpm-entry-"));
    temporaryRoots.push(root);
    const nodeExecutable = path.join(root, "bin", "node");
    const entrypoint = path.join(
      root,
      "lib",
      "node_modules",
      "corepack",
      "dist",
      "pnpm.js",
    );
    await fs.mkdir(path.dirname(entrypoint), { recursive: true });
    await fs.mkdir(path.dirname(nodeExecutable), { recursive: true });
    await fs.writeFile(nodeExecutable, "node");
    await fs.writeFile(
      entrypoint,
      "#!/usr/bin/env node\nconsole.log('pnpm');\n",
    );

    await expect(
      resolveReleasePnpmEntrypoint({ environment: {}, nodeExecutable }),
    ).resolves.toBe(await fs.realpath(entrypoint));
  });

  it("rejects a non-Node bundled pnpm entrypoint", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vj-pnpm-shim-"));
    temporaryRoots.push(root);
    const nodeExecutable = path.join(root, "bin", "node");
    const entrypoint = path.join(
      root,
      "lib",
      "node_modules",
      "corepack",
      "dist",
      "pnpm.js",
    );
    await fs.mkdir(path.dirname(entrypoint), { recursive: true });
    await fs.mkdir(path.dirname(nodeExecutable), { recursive: true });
    await fs.writeFile(nodeExecutable, "node");
    await fs.writeFile(entrypoint, "#!/bin/sh\nexec node pnpm.cjs\n");

    await expect(
      resolveReleasePnpmEntrypoint({ environment: {}, nodeExecutable }),
    ).rejects.toThrow("not a Node CLI");
  });

  it("rejects an override outside the verified Node toolchain", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vj-pnpm-pin-"));
    temporaryRoots.push(root);
    const nodeExecutable = path.join(root, "bin", "node");
    const bundled = path.join(
      root,
      "lib",
      "node_modules",
      "corepack",
      "dist",
      "pnpm.js",
    );
    const foreign = path.join(root, "foreign-pnpm.js");
    await fs.mkdir(path.dirname(bundled), { recursive: true });
    await fs.mkdir(path.dirname(nodeExecutable), { recursive: true });
    await Promise.all([
      fs.writeFile(nodeExecutable, "node"),
      fs.writeFile(bundled, "#!/usr/bin/env node\n"),
      fs.writeFile(foreign, "#!/usr/bin/env node\n"),
    ]);

    await expect(
      resolveReleasePnpmEntrypoint({
        environment: { VJ_ENGINE_RELEASE_PNPM_ENTRY: foreign },
        nodeExecutable,
      }),
    ).rejects.toThrow("must use the Corepack entrypoint bundled with");
  });
});
