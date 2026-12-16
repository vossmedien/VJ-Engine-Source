import { describe, expect, it } from "vitest";
import { outputWindowCloseAction } from "./outputWindowRecovery";

describe("output window recovery", () => {
  it("recovers only an unexpected window loss", () => {
    expect(
      outputWindowCloseAction({
        appQuitting: false,
        closeRequested: false,
        recoveryInFlight: false,
      }),
    ).toBe("recover");
  });

  it("does not reopen an explicitly closed window or a quitting app", () => {
    expect(
      outputWindowCloseAction({
        appQuitting: false,
        closeRequested: true,
        recoveryInFlight: false,
      }),
    ).toBe("close");
    expect(
      outputWindowCloseAction({
        appQuitting: true,
        closeRequested: false,
        recoveryInFlight: false,
      }),
    ).toBe("close");
  });

  it("keeps renderer recovery singular", () => {
    expect(
      outputWindowCloseAction({
        appQuitting: false,
        closeRequested: false,
        recoveryInFlight: true,
      }),
    ).toBe("wait");
  });
});
