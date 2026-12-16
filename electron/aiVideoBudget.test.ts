import { describe, expect, it } from "vitest";
import { summarizeAiVideoBudget } from "./aiVideoBudget";

describe("summarizeAiVideoBudget", () => {
  it("counts completed and reserved paid jobs separately", () => {
    const summary = summarizeAiVideoBudget(
      [
        { estimatedCostUsd: 1.2, mock: false, status: "completed" },
        { estimatedCostUsd: 0.8, mock: false, status: "running" },
        { estimatedCostUsd: 0.5, mock: false, status: "queued" },
        { estimatedCostUsd: 0.3, mock: false, status: "error" },
        { estimatedCostUsd: 1, mock: true, status: "completed" },
      ],
      "2026-07-06T10:00:00.000Z",
    );

    expect(summary.completedPaidUsd).toBe(1.2);
    expect(summary.reservedPaidUsd).toBe(1.3);
    expect(summary.committedOrReservedUsd).toBe(2.5);
    expect(summary.failedPaidUsd).toBe(0.3);
    expect(summary.providerBlocked).toBe(false);
    expect(summary.providerBlockReason).toBeNull();
    expect(summary.remainingSessionUsd).toBe(7.5);
    expect(summary.paidJobs).toBe(4);
    expect(summary.totalJobs).toBe(5);
    expect(summary.updatedAt).toBe("2026-07-06T10:00:00.000Z");
  });

  it("marks provider spend-cap errors as blocked", () => {
    const summary = summarizeAiVideoBudget([
      {
        error:
          "Google AI video request failed with 429: spending cap exceeded.",
        estimatedCostUsd: 1,
        mock: false,
        status: "error",
      },
    ]);

    expect(summary.providerBlocked).toBe(true);
    expect(summary.providerBlockReason).toBe("spend-cap");
  });

  it("marks quota and resource-exhausted errors as blocked", () => {
    for (const error of [
      "RESOURCE_EXHAUSTED: quota exceeded for video generation.",
      "Billing budget has been exhausted.",
      "insufficient credits for this request.",
    ]) {
      const summary = summarizeAiVideoBudget([
        {
          error,
          estimatedCostUsd: 1,
          mock: false,
          status: "error",
        },
      ]);

      expect(summary.providerBlocked).toBe(true);
      expect(summary.providerBlockReason).toBe("spend-cap");
    }
  });
});
