import fs from "node:fs";
import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { runReleaseEntry } from "./release-entry.mjs";
import { withReleaseLock } from "./release-lock.mjs";

describe("release entry", () => {
  it("uses an AST-enforced static-import allowlist before the guarded release bootstrap", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "release-entry.mjs"),
      "utf8",
    );
    const staticImports = staticImportSpecifiers(source);

    expect(staticImports).toEqual([
      "node:fs/promises",
      "node:path",
      "node:url",
    ]);
  });

  it("detects side-effect, multiline and re-exported static dependencies", () => {
    expect(
      staticImportSpecifiers(`
        import "./side-effect.mjs";
        import {
          unsafe
        } from "./multiline.mjs";
        export * from "./re-export-all.mjs";
        export { unsafe as renamed } from "./re-export-named.mjs";
        const lazy = import("./allowed-dynamic.mjs");
      `),
    ).toEqual([
      "./side-effect.mjs",
      "./multiline.mjs",
      "./re-export-all.mjs",
      "./re-export-named.mjs",
    ]);
  });

  it("archives inside the release lock before Node, capacity and workflow checks", async () => {
    const order: string[] = [];
    const environment: Record<string, string> = {};

    const result = await runReleaseEntry("package", {
      acquireLock: async ({ task }: { task: (token: string) => unknown }) => {
        order.push("lock");
        return task("release-token");
      },
      archiveArtifacts: async () => {
        order.push("archive");
        return { archiveRoot: "/archive", archived: ["/old-app"] };
      },
      assertNodeVersion: () => {
        order.push("node");
        return { ok: true };
      },
      environment,
      projectRoot: "/fixture",
      releaseLock: fakeReleaseLock(),
      runCapacity: async () => {
        order.push("capacity");
      },
      runWorkflow: async (mode: string) => {
        expect(mode).toBe("package");
        expect(environment.VJ_ENGINE_RELEASE_LOCK_TOKEN).toBe("release-token");
        expect(environment.VJ_ENGINE_RELEASE_CHANNEL).toBe("release");
        expect(environment.VJ_ENGINE_RELEASE_ARTIFACTS_ARCHIVED_FOR_TOKEN).toBe(
          "release-token",
        );
        order.push("workflow");
      },
    });

    expect(order).toEqual(["lock", "archive", "node", "capacity", "workflow"]);
    expect(result).toMatchObject({ mode: "package", ok: true });
    expect(environment).toEqual({});
  });

  it("validates a real inherited lock and reuses its archive record in nested workflows", async () => {
    const projectRoot = await fsPromises.mkdtemp(
      path.join(os.tmpdir(), "vj-release-entry-nested-"),
    );
    const lockPath = path.join(projectRoot, "outputs", ".release-lock");
    await fsPromises.mkdir(path.dirname(lockPath), { recursive: true });
    const environment: Record<string, string> = {};
    const archiveArtifacts = vi.fn();
    const acquireLock = vi.fn();
    const runWorkflow = vi.fn();

    try {
      archiveArtifacts.mockResolvedValue({ archived: ["old"] });
      await withReleaseLock({
        lockPath,
        task: async (token: string) => {
          environment.VJ_ENGINE_RELEASE_LOCK_TOKEN = token;
          const common = {
            acquireLock,
            archiveArtifacts,
            assertNodeVersion: () => ({ ok: true }),
            environment,
            projectRoot,
            runCapacity: async () => undefined,
            runWorkflow,
          };

          const first = await runReleaseEntry("package", common);
          const nested = await runReleaseEntry("smoke", common);

          expect(first.archivedEvidence).toEqual({ archived: ["old"] });
          expect(nested.archivedEvidence).toEqual({ archived: ["old"] });
        },
      });

      expect(acquireLock).not.toHaveBeenCalled();
      expect(archiveArtifacts).toHaveBeenCalledTimes(1);
      expect(runWorkflow).toHaveBeenNthCalledWith(
        1,
        "package",
        expect.objectContaining({ environment }),
      );
      expect(runWorkflow).toHaveBeenNthCalledWith(
        2,
        "smoke",
        expect.objectContaining({ environment }),
      );
    } finally {
      await fsPromises.rm(projectRoot, { force: true, recursive: true });
    }
  });

  it("does not trust a matching archive environment token without a lock record", async () => {
    const archiveArtifacts = vi.fn().mockResolvedValue({ archived: ["stale"] });
    const releaseLock = fakeReleaseLock();

    await runReleaseEntry("package", {
      acquireLock: async ({ task }: { task: (token: string) => unknown }) =>
        task("release-token"),
      archiveArtifacts,
      assertNodeVersion: () => ({ ok: true }),
      environment: {
        VJ_ENGINE_RELEASE_ARTIFACTS_ARCHIVED_FOR_TOKEN: "release-token",
      },
      releaseLock,
      runCapacity: async () => undefined,
      runWorkflow: async () => undefined,
    });

    expect(archiveArtifacts).toHaveBeenCalledTimes(1);
    expect(releaseLock.writeReleaseArchiveRecord).toHaveBeenCalledTimes(1);
  });

  it("rejects a freely supplied inherited lock token before archival", async () => {
    const projectRoot = await fsPromises.mkdtemp(
      path.join(os.tmpdir(), "vj-release-entry-unowned-"),
    );
    const archiveArtifacts = vi.fn();

    try {
      await expect(
        runReleaseEntry("package", {
          archiveArtifacts,
          assertNodeVersion: () => ({ ok: true }),
          environment: {
            VJ_ENGINE_RELEASE_ARTIFACTS_ARCHIVED_FOR_TOKEN: "free-token",
            VJ_ENGINE_RELEASE_LOCK_TOKEN: "free-token",
          },
          projectRoot,
          runCapacity: async () => undefined,
          runWorkflow: async () => undefined,
        }),
      ).rejects.toThrow("release_lock_owner_missing_or_invalid");
      expect(archiveArtifacts).not.toHaveBeenCalled();
    } finally {
      await fsPromises.rm(projectRoot, { force: true, recursive: true });
    }
  });

  it("invalidates stale artifacts even when the Node preflight then fails", async () => {
    const order: string[] = [];

    await expect(
      runReleaseEntry("package", {
        acquireLock: async ({ task }: { task: (token: string) => unknown }) =>
          task("release-token"),
        archiveArtifacts: async () => {
          order.push("archive");
          return null;
        },
        assertNodeVersion: () => {
          order.push("node");
          throw new Error("unsupported Node");
        },
        environment: {},
        releaseLock: fakeReleaseLock(),
        runCapacity: async () => {
          order.push("capacity");
        },
        runWorkflow: async () => {
          order.push("workflow");
        },
      }),
    ).rejects.toThrow("unsupported Node");
    expect(order).toEqual(["archive", "node"]);
  });
});

function staticImportSpecifiers(source: string): string[] {
  const sourceFile = ts.createSourceFile(
    "release-entry.mjs",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  return sourceFile.statements
    .filter(
      (statement): statement is ts.ImportDeclaration | ts.ExportDeclaration =>
        ts.isImportDeclaration(statement) ||
        (ts.isExportDeclaration(statement) &&
          statement.moduleSpecifier !== undefined),
    )
    .map((statement) => {
      const specifier = statement.moduleSpecifier;
      return specifier && ts.isStringLiteral(specifier)
        ? specifier.text
        : "<non-literal>";
    });
}

function fakeReleaseLock(record: unknown = null) {
  return {
    assertOwnedReleaseLock: vi.fn().mockResolvedValue({
      pid: process.pid,
      token: "release-token",
    }),
    readReleaseArchiveRecord: vi.fn().mockResolvedValue(record),
    withReleaseLock: vi.fn(),
    writeReleaseArchiveRecord: vi
      .fn()
      .mockImplementation(
        async (_lockPath: string, token: string, result: unknown) => ({
          archivedAt: new Date(0).toISOString(),
          ownerPid: process.pid,
          result,
          token,
        }),
      ),
  };
}
