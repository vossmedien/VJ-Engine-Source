import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { materializeRequiredDependencyLicenses } from "./package-third-party-licenses.mjs";

test("materializes the declared ISC notice only for the exact upstream package", async () => {
  const stageRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "vj-license-test-"),
  );
  const packageRoot = path.join(
    stageRoot,
    "node_modules",
    "strict-event-emitter-types",
  );
  await fs.mkdir(packageRoot, { recursive: true });
  await fs.writeFile(
    path.join(packageRoot, "package.json"),
    JSON.stringify({
      license: "ISC",
      name: "strict-event-emitter-types",
      version: "2.0.0",
    }),
  );
  try {
    await materializeRequiredDependencyLicenses(stageRoot);
    const notice = await fs.readFile(path.join(packageRoot, "LICENSE"), "utf8");
    expect(notice).toMatch(/Brian Terlson/u);
    expect(notice).toMatch(/ISC License/u);
    expect(notice).toMatch(
      /not presented as a publisher-provided copyright notice/u,
    );
  } finally {
    await fs.rm(stageRoot, { force: true, recursive: true });
  }
});

test("rejects a dependency whose published identity no longer matches", async () => {
  const stageRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "vj-license-test-"),
  );
  const packageRoot = path.join(
    stageRoot,
    "node_modules",
    "strict-event-emitter-types",
  );
  await fs.mkdir(packageRoot, { recursive: true });
  await fs.writeFile(
    path.join(packageRoot, "package.json"),
    JSON.stringify({
      license: "MIT",
      name: "strict-event-emitter-types",
      version: "2.0.0",
    }),
  );
  try {
    await expect(
      materializeRequiredDependencyLicenses(stageRoot),
    ).rejects.toThrow(/unexpected dependency/u);
  } finally {
    await fs.rm(stageRoot, { force: true, recursive: true });
  }
});
