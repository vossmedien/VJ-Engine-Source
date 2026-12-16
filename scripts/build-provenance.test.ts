import { describe, expect, it } from "vitest";
import { createBuildProvenance } from "./build-provenance.mjs";

describe("build provenance", () => {
  it("records a reproducible version, commit, timestamp and channel", async () => {
    const calls: string[][] = [];
    const provenance = await createBuildProvenance({
      environment: { VJ_ENGINE_RELEASE_CHANNEL: "Nightly QA" },
      now: () => new Date("2026-08-25T12:00:00.000Z"),
      packageJson: { name: "vj-engine", version: "1.2.3" },
      projectRoot: "/project",
      runGit: async (_root: string, args: string[]) => {
        calls.push(args);
        return args[0] === "rev-parse"
          ? "1234567890abcdef1234567890abcdef12345678"
          : "";
      },
    });

    expect(provenance).toEqual({
      buildId: "1.2.3-1234567890ab-nightly-qa",
      builtAt: "2026-08-25T12:00:00.000Z",
      channel: "nightly-qa",
      commitSha: "1234567890abcdef1234567890abcdef12345678",
      dirty: false,
      product: "vj-engine",
      schemaVersion: 1,
      version: "1.2.3",
    });
    expect(calls).toEqual([
      ["rev-parse", "HEAD"],
      ["status", "--porcelain", "--", ".", ":(exclude).inhouse-source"],
    ]);
  });

  it("marks a dirty configured-SHA build only when it matches HEAD", async () => {
    const calls: string[][] = [];
    const provenance = await createBuildProvenance({
      environment: {
        VJ_ENGINE_BUILD_SHA: "abcdef0123456789",
        VJ_ENGINE_RELEASE_CHANNEL: "release",
      },
      now: () => new Date("2026-08-25T12:00:00.000Z"),
      packageJson: { name: "vj-engine", version: "2.0.0" },
      projectRoot: "/project",
      runGit: async (_root: string, args: string[]) => {
        calls.push(args);
        return args[0] === "rev-parse"
          ? "abcdef0123456789"
          : " M electron/main.ts";
      },
    });

    expect(provenance).toMatchObject({
      buildId: "2.0.0-abcdef012345-release-dirty",
      commitSha: "abcdef0123456789",
      dirty: true,
    });
    expect(calls).toEqual([
      ["rev-parse", "HEAD"],
      ["status", "--porcelain", "--", ".", ":(exclude).inhouse-source"],
    ]);
  });

  it("rejects a configured SHA that does not match HEAD", async () => {
    await expect(
      createBuildProvenance({
        environment: {
          VJ_ENGINE_BUILD_SHA: "forged",
          VJ_ENGINE_RELEASE_CHANNEL: "release",
        },
        packageJson: { name: "vj-engine", version: "2.0.0" },
        projectRoot: "/project",
        runGit: async () => "actual-head",
      }),
    ).rejects.toThrow("Configured build SHA does not match HEAD");
  });
});
