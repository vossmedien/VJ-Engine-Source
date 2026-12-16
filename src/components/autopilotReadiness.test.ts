import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { buildAutopilotReadiness } from "./autopilotReadiness";

describe("buildAutopilotReadiness", () => {
  it("asks for cost confirmation before starting paid AI runs", () => {
    const readiness = buildAutopilotReadiness({
      activeSourceCount: 2,
      budgetExceeded: false,
      costConfirmed: false,
      estimatedCostLabel: "$0.80",
      messages: de,
      needsCostConfirmation: true,
      plannedClipCount: 42,
      providersLoaded: true,
      running: false,
    });

    expect(readiness.tone).toBe("warn");
    expect(readiness.title).toBe(de.operations.autopilotReadinessCostTitle);
    expect(readiness.detail).toContain("$0.80");
  });

  it("shows a ready summary when sources and cost are valid", () => {
    const readiness = buildAutopilotReadiness({
      activeSourceCount: 3,
      budgetExceeded: false,
      costConfirmed: true,
      estimatedCostLabel: "$2.40",
      messages: de,
      needsCostConfirmation: true,
      plannedClipCount: 45,
      providersLoaded: true,
      running: false,
    });

    expect(readiness.tone).toBe("ready");
    expect(readiness.detail).toContain("3 Quellen");
    expect(readiness.detail).toContain("45 Clips");
  });
});
