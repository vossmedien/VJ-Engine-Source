import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { friendlyIssueMessage } from "./hardeningIssueCopy";

describe("friendlyIssueMessage", () => {
  it("maps output and worker warnings to user-facing guidance", () => {
    expect(
      friendlyIssueMessage(
        {
          id: "output-window-closed",
          level: "warn",
          message: "Fullscreen output window is closed.",
        },
        de,
      ),
    ).toBe(de.hardening.outputWindowClosed);

    expect(
      friendlyIssueMessage(
        {
          id: "worker-error-jobs",
          level: "warn",
          message: "2 worker job(s) ended with errors.",
        },
        de,
      ),
    ).toBe(de.hardening.workerJobsFailed);
  });
});
