import { describe, expect, it } from "vitest";
import { resolveMacosPackageMetadata } from "./macos-package-metadata.mjs";

describe("macOS package metadata", () => {
  it("registers the secure Playlist Curator callback scheme", () => {
    const macosPackageMetadata = resolveMacosPackageMetadata({
      VJ_ENGINE_MAC_TEAM_ID: "A1B2C3D4E5",
    });
    expect(macosPackageMetadata.appBundleId).toBe("de.vossmedien.vjengine");
    expect(macosPackageMetadata.teamIdentifier).toBe("A1B2C3D4E5");
    expect(macosPackageMetadata.extendInfo.CFBundleIconFile).toBe(
      "VJEngine.icns",
    );
    expect(macosPackageMetadata.extendInfo.CFBundleURLTypes).toEqual([
      {
        CFBundleURLName: "de.vossmedien.vjengine",
        CFBundleURLSchemes: ["vjengine"],
      },
    ]);
  });

  it("requires an explicit valid Team ID for a release", () => {
    expect(() => resolveMacosPackageMetadata({})).toThrow(
      "VJ_ENGINE_MAC_TEAM_ID",
    );
  });
});
