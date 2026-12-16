import { describe, expect, it } from "vitest";
import {
  macosSignOptions,
  parseDeveloperIdApplicationIdentities,
} from "./macos-signing.mjs";

describe("macOS signing", () => {
  it("selects only Developer ID Application identities", () => {
    const output = `
      1) AAA "Apple Development: Example (TEAM)"
      2) BBB "Developer ID Application: Example GmbH (TEAM)"
         2 valid identities found
    `;
    expect(parseDeveloperIdApplicationIdentities(output)).toEqual([
      "Developer ID Application: Example GmbH (TEAM)",
    ]);
  });

  it("keeps app and ShazamKit entitlements explicit", () => {
    const options = macosSignOptions(
      "Developer ID Application: Example",
      "/entitlements.plist",
    );
    const resources =
      "/Build/VJ Engine.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources";
    expect(options.ignore(resources + "/de_NEUTER.lproj/locale.pak")).toBe(true);
    expect(options.ignore(resources + "/de.lproj/helper")).toBe(false);
    expect(options.ignore("/Build/VJ Engine.app")).toBe(false);
    expect(options.strictVerify).toBe(true);
    expect(options.optionsForFile("/Build/VJ Engine.app")).toMatchObject({
      entitlements: "/entitlements.plist",
      hardenedRuntime: true,
    });
    expect(options.optionsForFile("/Build/vj-shazamkit-helper")).toMatchObject({
      entitlements: "/entitlements.plist",
    });
    expect(
      options.optionsForFile(
        "/Build/VJ Engine Helper.app/Contents/MacOS/helper",
      ),
    ).toBeUndefined();
  });
});
