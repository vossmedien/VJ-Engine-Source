import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  packagePublicationReceiptPath,
  publishPackageArtifacts,
  verifyPackagePublication,
  writePackageEvidence,
} from "./package-evidence.mjs";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => fs.rm(root, { force: true, recursive: true })),
  );
});

describe("writePackageEvidence", () => {
  it("persists build-scoped inventory, sizes and runtime dependencies", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vj-evidence-test-"));
    roots.push(root);
    const appPath = path.join(root, "VJ Engine.app");
    const resourcesPath = path.join(appPath, "Contents", "Resources");
    await fs.mkdir(resourcesPath, { recursive: true });
    await fs.writeFile(path.join(resourcesPath, "app.asar"), "asar-payload");
    await fs.writeFile(path.join(appPath, "Contents", "marker"), "app");

    const result = await writePackageEvidence({
      appPath,
      buildProvenance: {
        buildId: "0.2.0-abcdef-release",
        commitSha: "abcdef",
      },
      bundleIdentity: { architectures: ["arm64"] },
      inventory: {
        asarEntries: 42,
        ok: true,
        runtimeDependencies: [
          {
            direct: true,
            name: "ws",
            packagePath: "node_modules/ws",
            version: "8.21.0",
          },
          {
            direct: true,
            name: "zod",
            packagePath: "node_modules/zod",
            version: "4.4.3",
          },
        ],
      },
      packageJson: {
        dependencies: { ws: "8.21.0", zod: "4.4.3" },
      },
      releaseRoot: path.join(root, "release"),
    });

    expect(result.report.asarSizeBytes).toBe(12);
    expect(result.report.appSizeBytes).toBeGreaterThan(12);
    expect(result.report.runtimeDependencies).toEqual([
      {
        direct: true,
        name: "ws",
        packagePath: "node_modules/ws",
        version: "8.21.0",
      },
      {
        direct: true,
        name: "zod",
        packagePath: "node_modules/zod",
        version: "4.4.3",
      },
    ]);
    expect(JSON.parse(await fs.readFile(result.reportPath, "utf8"))).toEqual(
      result.report,
    );
  });

  it("publishes a candidate and its evidence only as final directory renames", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vj-publish-test-"));
    roots.push(root);
    const candidateApp = path.join(root, "candidate", "app");
    const candidateEvidence = path.join(root, "candidate", "evidence");
    const finalApp = path.join(root, "release", "app");
    const finalEvidence = path.join(root, "release", "evidence", "build");
    await fs.mkdir(candidateApp, { recursive: true });
    await fs.mkdir(candidateEvidence, { recursive: true });
    const provenance = {
      buildId: "0.2.0-abcdef-release",
      commitSha: "abcdef",
      version: "0.2.0",
    };
    const candidateAppPath = path.join(candidateApp, "VJ Engine.app");
    await fs.mkdir(path.join(candidateAppPath, "Contents", "Resources"), {
      recursive: true,
    });
    await fs.writeFile(path.join(candidateApp, "candidate.txt"), "app");
    await fs.writeFile(
      path.join(
        candidateAppPath,
        "Contents",
        "Resources",
        "build-provenance.json",
      ),
      JSON.stringify(provenance),
    );
    await fs.writeFile(
      path.join(candidateEvidence, "package-inventory.json"),
      JSON.stringify({
        appPath: path.join(finalApp, "VJ Engine.app"),
        buildProvenance: provenance,
        ok: true,
      }),
    );

    const publication = await publishPackageArtifacts({
      candidateAppDirectory: candidateApp,
      candidateEvidenceDirectory: candidateEvidence,
      finalAppDirectory: finalApp,
      finalEvidenceDirectory: finalEvidence,
      now: () => new Date("2026-08-28T18:00:00.000Z"),
    });
    expect(publication).toMatchObject({
      appDirectory: finalApp,
      evidenceDirectory: finalEvidence,
      receipt: {
        buildProvenance: provenance,
        protocolVersion: 1,
        publishedAt: "2026-08-28T18:00:00.000Z",
      },
      receiptPath: packagePublicationReceiptPath(path.dirname(finalApp)),
    });
    await expect(
      fs.readFile(path.join(finalApp, "candidate.txt"), "utf8"),
    ).resolves.toBe("app");
    await expect(
      verifyPackagePublication({
        appPath: path.join(finalApp, "VJ Engine.app"),
        releaseRoot: path.dirname(finalApp),
      }),
    ).resolves.toMatchObject({
      appProvenance: provenance,
      receipt: { buildProvenance: provenance },
    });
    const installedAppPath = path.join(root, "Applications", "VJ Engine.app");
    await fs.mkdir(path.dirname(installedAppPath), { recursive: true });
    await fs.cp(path.join(finalApp, "VJ Engine.app"), installedAppPath, {
      recursive: true,
    });
    await expect(
      verifyPackagePublication({
        allowAppRelocation: true,
        appPath: installedAppPath,
        releaseRoot: path.dirname(finalApp),
      }),
    ).resolves.toMatchObject({ appProvenance: provenance });
    await expect(
      verifyPackagePublication({
        appPath: installedAppPath,
        releaseRoot: path.dirname(finalApp),
      }),
    ).rejects.toThrow("app path mismatch");

    await fs.appendFile(
      path.join(finalEvidence, "package-inventory.json"),
      "tampered",
    );
    await expect(
      verifyPackagePublication({
        appPath: path.join(finalApp, "VJ Engine.app"),
        releaseRoot: path.dirname(finalApp),
      }),
    ).rejects.toThrow("evidence digest mismatch");
  });

  it("rolls publication back without leaving current green evidence", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "vj-publish-rollback-"),
    );
    roots.push(root);
    const candidateApp = path.join(root, "candidate", "app");
    const candidateEvidence = path.join(root, "candidate", "evidence");
    const finalApp = path.join(root, "release", "app");
    const finalEvidence = path.join(root, "release", "evidence", "build");
    await fs.mkdir(candidateApp, { recursive: true });
    await fs.mkdir(candidateEvidence, { recursive: true });
    const rename = async (source: string, target: string) => {
      if (source === candidateEvidence) throw new Error("simulated failure");
      await fs.rename(source, target);
    };

    await expect(
      publishPackageArtifacts({
        candidateAppDirectory: candidateApp,
        candidateEvidenceDirectory: candidateEvidence,
        finalAppDirectory: finalApp,
        finalEvidenceDirectory: finalEvidence,
        fsApi: { ...fs, rename },
      }),
    ).rejects.toThrow("atomically publish");
    await expect(fs.stat(candidateApp)).resolves.toBeDefined();
    await expect(fs.stat(candidateEvidence)).resolves.toBeDefined();
    await expect(fs.stat(finalApp)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.stat(finalEvidence)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(
      fs.stat(packagePublicationReceiptPath(path.dirname(finalApp))),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses to overwrite a current candidate or evidence directory", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "vj-publish-existing-"),
    );
    roots.push(root);
    const candidateApp = path.join(root, "candidate", "app");
    const candidateEvidence = path.join(root, "candidate", "evidence");
    const finalApp = path.join(root, "release", "app");
    const finalEvidence = path.join(root, "release", "evidence", "build");
    await Promise.all(
      [candidateApp, candidateEvidence, finalApp].map((directory) =>
        fs.mkdir(directory, { recursive: true }),
      ),
    );

    await expect(
      publishPackageArtifacts({
        candidateAppDirectory: candidateApp,
        candidateEvidenceDirectory: candidateEvidence,
        finalAppDirectory: finalApp,
        finalEvidenceDirectory: finalEvidence,
      }),
    ).rejects.toThrow("Refusing to replace unarchived release artifact");
    await expect(fs.stat(candidateApp)).resolves.toBeDefined();
    await expect(fs.stat(candidateEvidence)).resolves.toBeDefined();
  });
});
