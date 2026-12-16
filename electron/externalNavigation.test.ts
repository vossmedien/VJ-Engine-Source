import { describe, expect, it, vi } from "vitest";
import {
  GOOGLE_AI_BILLING_URL,
  handleMainWindowOpen,
} from "./externalNavigation";

describe("handleMainWindowOpen", () => {
  it("opens the allowlisted Google billing page outside Electron", () => {
    const openExternal = vi.fn().mockResolvedValue(undefined);

    expect(handleMainWindowOpen(GOOGLE_AI_BILLING_URL, openExternal)).toEqual({
      action: "deny",
    });
    expect(openExternal).toHaveBeenCalledWith(GOOGLE_AI_BILLING_URL);
  });

  it("keeps untrusted window-open requests blocked", () => {
    const openExternal = vi.fn().mockResolvedValue(undefined);

    expect(
      handleMainWindowOpen("https://example.test/phishing", openExternal),
    ).toEqual({ action: "deny" });
    expect(openExternal).not.toHaveBeenCalled();
  });
});
