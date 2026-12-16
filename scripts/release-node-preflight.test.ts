import { describe, expect, it } from "vitest";
import {
  assertReleaseNodeVersion,
  minimumReleaseNodeVersion,
} from "./release-node-preflight.mjs";

describe("release Node.js preflight", () => {
  it("accepts the supported Node.js 24 line at or above the minimum", () => {
    expect(assertReleaseNodeVersion("24.15.0").ok).toBe(true);
    expect(assertReleaseNodeVersion("v24.19.0").ok).toBe(true);
    expect(() => assertReleaseNodeVersion("25.0.0")).toThrow(
      "requires Node.js 24.x",
    );
  });

  it("rejects the default Node 22 runtime with an actionable error", () => {
    expect(() => assertReleaseNodeVersion("22.23.1")).toThrow(
      `requires Node.js 24.x >=${minimumReleaseNodeVersion}; current Node.js is 22.23.1`,
    );
  });

  it("rejects versions immediately below the supported floor", () => {
    expect(() => assertReleaseNodeVersion("24.14.99")).toThrow(
      `requires Node.js 24.x >=${minimumReleaseNodeVersion}`,
    );
    expect(() => assertReleaseNodeVersion("not-a-version")).toThrow(
      `requires Node.js 24.x >=${minimumReleaseNodeVersion}`,
    );
  });

  it("does not treat a prerelease of the minimum stable version as sufficient", () => {
    expect(() => assertReleaseNodeVersion("24.15.0-rc.1")).toThrow(
      `requires Node.js 24.x >=${minimumReleaseNodeVersion}; current Node.js is 24.15.0-rc.1`,
    );
    expect(assertReleaseNodeVersion("24.15.1-rc.1").ok).toBe(true);
  });

  it("rejects invalid empty and leading-zero numeric identifiers", () => {
    for (const version of [
      "024.15.0",
      "24.015.0",
      "24.15.00",
      "24.15.1-01",
      "24.15.1-rc..1",
      "24.15.1-",
      "24.15.1+meta..1",
      "24.15.1+",
    ]) {
      expect(() => assertReleaseNodeVersion(version), version).toThrow(
        `requires Node.js 24.x >=${minimumReleaseNodeVersion}`,
      );
    }
    expect(assertReleaseNodeVersion("24.15.1+build.001").ok).toBe(true);
  });

  it("compares arbitrarily large numeric identifiers without precision loss", () => {
    expect(
      assertReleaseNodeVersion(
        "24.9007199254740993.0",
        "24.9007199254740992.999999999999999999999999",
      ).ok,
    ).toBe(true);
    expect(() =>
      assertReleaseNodeVersion(
        "24.9007199254740992.0",
        "24.9007199254740993.0",
      ),
    ).toThrow("requires Node.js");
    expect(
      assertReleaseNodeVersion(
        "24.15.1-rc.9007199254740993",
        "24.15.1-rc.9007199254740992",
      ).ok,
    ).toBe(true);
  });

  it("uses SemVer ASCII ordering for non-numeric prerelease identifiers", () => {
    expect(assertReleaseNodeVersion("24.15.1-z", "24.15.1-Z").ok).toBe(true);
    expect(() => assertReleaseNodeVersion("24.15.1-Z", "24.15.1-z")).toThrow(
      "requires Node.js",
    );
  });
});
