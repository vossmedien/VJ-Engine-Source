import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveProjectRoot } from "./projectRoot";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots) fs.rmSync(root, { force: true, recursive: true });
  roots.length = 0;
});

describe("resolveProjectRoot", () => {
  it("always resolves packaged runtime files from signed app resources", () => {
    const resourcesRoot = temporaryRoot("resources");
    const configuredRoot = temporaryRoot("configured");
    seedProjectRoot(path.join(resourcesRoot, "app.asar.unpacked"));
    seedProjectRoot(configuredRoot);

    expect(
      resolveProjectRoot(
        "/Applications/VJ Engine.app/Contents/Resources/app.asar",
        {
          configuredRoot,
          isPackaged: true,
          resourcesPath: resourcesRoot,
        },
      ),
    ).toBe(path.join(resourcesRoot, "app.asar.unpacked"));
  });

  it("does not mask missing packaged runtime files with a source checkout", () => {
    const resourcesRoot = temporaryRoot("resources-missing");
    const configuredRoot = temporaryRoot("configured-valid");
    seedProjectRoot(configuredRoot);

    expect(
      resolveProjectRoot(
        "/Applications/VJ Engine.app/Contents/Resources/app.asar",
        {
          configuredRoot,
          isPackaged: true,
          resourcesPath: resourcesRoot,
        },
      ),
    ).toBe(path.join(resourcesRoot, "app.asar.unpacked"));
  });
});

function temporaryRoot(label: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `vj-root-${label}-`));
  roots.push(root);
  return root;
}

function seedProjectRoot(root: string): void {
  fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(root, "worker", "vj_engine"), { recursive: true });
  fs.writeFileSync(path.join(root, "scripts", "run-python.sh"), "#!/bin/sh\n");
}
