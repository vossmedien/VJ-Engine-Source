import { describe, expect, it } from "vitest";
import { isOutputCloseShortcut } from "./outputShortcuts";

describe("output window shortcuts", () => {
  it("closes the output with Command/Ctrl+W", () => {
    expect(
      isOutputCloseShortcut({
        key: "w",
        meta: true,
        type: "keyDown",
      }),
    ).toBe(true);
    expect(
      isOutputCloseShortcut({
        control: true,
        key: "W",
        type: "keyDown",
      }),
    ).toBe(true);
  });

  it("ignores Escape, typing, and plain letters", () => {
    expect(isOutputCloseShortcut({ key: "Escape", type: "keyDown" })).toBe(
      false,
    );
    expect(isOutputCloseShortcut({ key: "w", type: "keyDown" })).toBe(false);
    expect(
      isOutputCloseShortcut({ key: "w", meta: true, type: "keyDown" }),
    ).toBe(true);
    expect(
      isOutputCloseShortcut({
        key: "Escape",
        type: "keyUp",
      }),
    ).toBe(false);
  });
});
