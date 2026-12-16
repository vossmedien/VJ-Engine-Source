import { describe, expect, it } from "vitest";
import {
  assertOutputWindowSmokeResult,
  type OutputWindowSmokeResult,
} from "./outputWindowSmoke";

const passingResult: OutputWindowSmokeResult = {
  bounds: { height: 1080, width: 1920, x: 0, y: 0 },
  created: true,
  fullscreen: true,
  fullscreenExpected: true,
  outputOpen: true,
  outputOpenAfterShortcut: false,
  shortcutClosed: true,
};

describe("output window smoke assertion", () => {
  it("accepts a window closed through the shortcut", () => {
    expect(() => assertOutputWindowSmokeResult(passingResult)).not.toThrow();
  });

  it("accepts a windowed preview when only one display is expected", () => {
    expect(() =>
      assertOutputWindowSmokeResult({
        ...passingResult,
        fullscreen: false,
        fullscreenExpected: false,
      }),
    ).not.toThrow();
  });

  it.each([
    ["creation", { created: false }],
    ["fullscreen", { fullscreen: false }],
    ["initial open state", { outputOpen: false }],
    ["shortcut close", { shortcutClosed: false }],
    ["final open state", { outputOpenAfterShortcut: true }],
  ])("rejects a failed %s check", (_label, failure) => {
    expect(() =>
      assertOutputWindowSmokeResult({ ...passingResult, ...failure }),
    ).toThrow("Output window Command/Ctrl+W smoke failed:");
  });
});
