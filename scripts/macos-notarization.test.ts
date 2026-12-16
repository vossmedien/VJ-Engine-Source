import path from "node:path";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import os from "node:os";
import { describe, expect, it } from "vitest";
import {
  archiveNotarizationEvidence,
  archivePackageReleaseArtifacts,
  defaultNotaryProfile,
  installBackupName,
  notarizationArtifactPaths,
  parseNotarySubmission,
  resolveNotaryProfile,
} from "./macos-notarization.mjs";

describe("macOS notarization", () => {
  it("uses the reusable local Keychain profile by default", () => {
    expect(resolveNotaryProfile({})).toBe(defaultNotaryProfile);
    expect(
      resolveNotaryProfile({ VJ_ENGINE_NOTARY_PROFILE: " team-notary " }),
    ).toBe("team-notary");
  });

  it("parses an accepted notarytool response", () => {
    expect(
      parseNotarySubmission(
        JSON.stringify({ id: "submission-id", status: "Accepted" }),
      ),
    ).toEqual({ id: "submission-id", status: "Accepted" });
  });

  it("rejects incomplete notarytool responses", () => {
    expect(() => parseNotarySubmission("not-json")).toThrow(
      "notarytool returned invalid JSON",
    );
    expect(() =>
      parseNotarySubmission(JSON.stringify({ id: "only-id" })),
    ).toThrow("missing id or status");
  });

  it("keeps all release evidence below outputs/release", () => {
    const paths = notarizationArtifactPaths("/repo");
    expect(paths.appPath).toBe(
      path.join(
        "/repo",
        "outputs/release/VJ Engine-darwin-arm64/VJ Engine.app",
      ),
    );
    expect(
      Object.values(paths).every((value) =>
        value.startsWith(path.join("/repo", "outputs", "release")),
      ),
    ).toBe(true);
  });

  it("creates deterministic UTC backup names", () => {
    expect(installBackupName(new Date("2026-08-04T12:34:56.789Z"))).toBe(
      "VJ Engine-20260804T123456Z.app",
    );
  });

  it("archives stale success evidence before a new release transaction", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-notary-test-"));
    try {
      const paths = notarizationArtifactPaths(root);
      fs.mkdirSync(paths.releaseRoot, { recursive: true });
      fs.writeFileSync(paths.archivePath, "old archive");
      fs.writeFileSync(paths.reportPath, '{"ok":true}');

      const result = await archiveNotarizationEvidence(root, {
        label: "before-0.2.0-build",
        now: () => new Date("2026-08-28T12:34:56.789Z"),
      });

      expect(result?.archived).toHaveLength(2);
      expect(fs.existsSync(paths.archivePath)).toBe(false);
      expect(fs.existsSync(paths.reportPath)).toBe(false);
      expect(result?.archived.every((target) => fs.existsSync(target))).toBe(
        true,
      );
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it("archives every top-level candidate artifact and matching build evidence without collisions", async () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-package-archive-test-"),
    );
    try {
      const paths = notarizationArtifactPaths(root);
      const buildId = "0.2.0-abcdef123456-release";
      const otherBuildId = "0.1.0-123456abcdef-release";
      fs.mkdirSync(paths.appPath, { recursive: true });
      fs.writeFileSync(path.join(paths.appPath, "marker"), "candidate");
      fs.writeFileSync(paths.archivePath, "old archive");
      fs.writeFileSync(
        path.join(paths.releaseRoot, "unexpected.txt"),
        "unique",
      );
      fs.mkdirSync(path.join(paths.releaseRoot, "evidence", buildId), {
        recursive: true,
      });
      fs.mkdirSync(path.join(paths.releaseRoot, "evidence", otherBuildId), {
        recursive: true,
      });
      fs.writeFileSync(
        path.join(paths.releaseRoot, "evidence", buildId, "package.json"),
        "target evidence",
      );
      fs.writeFileSync(
        path.join(paths.releaseRoot, "evidence", otherBuildId, "package.json"),
        "other evidence",
      );
      const collidingArchiveRoot = path.join(
        paths.releaseRoot,
        "archive",
        "20260828T123456789Z-before-package-0.2.0",
      );
      fs.mkdirSync(collidingArchiveRoot, { recursive: true });
      fs.writeFileSync(path.join(collidingArchiveRoot, "marker"), "preserved");

      const result = await archivePackageReleaseArtifacts(root, {
        buildIds: [buildId],
        label: "before-package-0.2.0",
        now: () => new Date("2026-08-28T12:34:56.789Z"),
      });

      expect(result?.archiveRoot).toBe(`${collidingArchiveRoot}-2`);
      expect(
        fs.readFileSync(path.join(collidingArchiveRoot, "marker"), "utf8"),
      ).toBe("preserved");
      expect(
        fs.readFileSync(
          path.join(
            result!.archiveRoot,
            "VJ Engine-darwin-arm64",
            "VJ Engine.app",
            "marker",
          ),
          "utf8",
        ),
      ).toBe("candidate");
      expect(
        fs.readFileSync(
          path.join(result!.archiveRoot, "unexpected.txt"),
          "utf8",
        ),
      ).toBe("unique");
      expect(
        fs.readFileSync(
          path.join(result!.archiveRoot, "evidence", buildId, "package.json"),
          "utf8",
        ),
      ).toBe("target evidence");
      expect(
        fs.readFileSync(
          path.join(
            paths.releaseRoot,
            "evidence",
            otherBuildId,
            "package.json",
          ),
          "utf8",
        ),
      ).toBe("other evidence");
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it("rolls archived artifacts back if a transaction move fails", async () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "vj-package-archive-rollback-test-"),
    );
    try {
      const paths = notarizationArtifactPaths(root);
      fs.mkdirSync(paths.releaseRoot, { recursive: true });
      fs.writeFileSync(path.join(paths.releaseRoot, "a.txt"), "a");
      fs.writeFileSync(path.join(paths.releaseRoot, "b.txt"), "b");
      const rename = async (source: string, target: string) => {
        if (path.basename(source) === "b.txt") {
          const error = new Error("simulated archive failure") as Error & {
            code?: string;
          };
          error.code = "EIO";
          throw error;
        }
        await fsPromises.rename(source, target);
      };

      await expect(
        archivePackageReleaseArtifacts(root, {
          fsApi: { ...fsPromises, rename },
          label: "rollback-test",
          now: () => new Date("2026-08-28T12:34:56.789Z"),
        }),
      ).rejects.toThrow("without data loss");

      expect(
        fs.readFileSync(path.join(paths.releaseRoot, "a.txt"), "utf8"),
      ).toBe("a");
      expect(
        fs.readFileSync(path.join(paths.releaseRoot, "b.txt"), "utf8"),
      ).toBe("b");
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  });

  it("packages and smoke-tests before notarization and installation", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "package-smoke-notarize-install-macos.mjs"),
      "utf8",
    );
    const packageStep = source.indexOf('"scripts/package-macos.mjs"');
    const smokeStep = source.indexOf('"scripts/smoke-release.mjs"');
    const notarizeStep = source.indexOf('"scripts/notarize-macos.mjs"');

    expect(packageStep).toBeGreaterThan(-1);
    expect(smokeStep).toBeGreaterThan(packageStep);
    expect(notarizeStep).toBeGreaterThan(smokeStep);
    expect(source).toContain('"--install"');
  });

  it("requires the guarded Node/lock/archive bootstrap before notarization mutations", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "notarize-macos.mjs"),
      "utf8",
    );
    const bootstrap = source.indexOf("await assertReleaseLeafBootstrap({");
    const publicationGate = source.indexOf("await verifyPackagePublication({");
    const firstArchiveMutation = source.indexOf(
      "await createArchive(paths.appPath, paths.uploadArchivePath)",
    );
    const firstAppleMutation = source.indexOf(
      'await capture("xcrun", [\n  "notarytool",\n  "submit"',
    );

    expect(bootstrap).toBeGreaterThan(-1);
    expect(publicationGate).toBeGreaterThan(bootstrap);
    expect(firstArchiveMutation).toBeGreaterThan(publicationGate);
    expect(firstAppleMutation).toBeGreaterThan(publicationGate);
    expect(firstArchiveMutation).toBeGreaterThan(bootstrap);
    expect(firstAppleMutation).toBeGreaterThan(bootstrap);
    expect(source).not.toContain("archiveNotarizationEvidence(");
    expect(source).toContain('"--allow-app-relocation"');
  });
});
