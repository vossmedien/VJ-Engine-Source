import { describe, expect, it, vi } from "vitest";
import { verifyMacBundleIdentity } from "./macos-bundle-identity.mjs";

describe("verifyMacBundleIdentity", () => {
  it("checks bundle id, version, architecture and signing team", async () => {
    const capture = vi.fn(async (command: string, args: string[]) => {
      if (command === "plutil") {
        return args[1] === "CFBundleIdentifier"
          ? "de.vossmedien.vjengine\n"
          : "0.2.0\n";
      }
      if (command === "lipo") return "arm64\n";
      return "Authority=Developer ID Application\nTeamIdentifier=A1B2C3D4E5\n";
    });

    await expect(
      verifyMacBundleIdentity({
        appPath: "/tmp/VJ Engine.app",
        capture,
        expectedBundleId: "de.vossmedien.vjengine",
        expectedTeamIdentifier: "A1B2C3D4E5",
        expectedVersion: "0.2.0",
      }),
    ).resolves.toEqual({
      architectures: ["arm64"],
      bundleId: "de.vossmedien.vjengine",
      teamIdentifier: "A1B2C3D4E5",
      version: "0.2.0",
    });
  });

  it("rejects an unexpected architecture", async () => {
    const capture = vi.fn(async (command: string, args: string[]) => {
      if (command === "plutil") {
        return args[1] === "CFBundleIdentifier"
          ? "de.vossmedien.vjengine"
          : "0.2.0";
      }
      if (command === "lipo") return "x86_64 arm64";
      return "TeamIdentifier=A1B2C3D4E5";
    });

    await expect(
      verifyMacBundleIdentity({
        appPath: "/tmp/VJ Engine.app",
        capture,
        expectedBundleId: "de.vossmedien.vjengine",
        expectedTeamIdentifier: "A1B2C3D4E5",
        expectedVersion: "0.2.0",
      }),
    ).rejects.toThrow("identity mismatch");
  });
});
