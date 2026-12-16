import { describe, expect, it } from "vitest";
import {
  availablePaidAiBudgetUsd,
  paidAiBudgetExceeded,
  summarizeAiVideoBudget,
} from "./aiVideoBudget";

describe("frontend AI video budget", () => {
  it("summarizes completed and reserved paid jobs", () => {
    const summary = summarizeAiVideoBudget(
      [
        paidJob("completed", 1.2),
        paidJob("running", 0.8),
        paidJob("queued", 0.5),
        paidJob("error", 0.3),
        { ...paidJob("completed", 1), mock: true },
      ],
      "2026-07-06T12:00:00.000Z",
    );

    expect(summary).toMatchObject({
      completedPaidUsd: 1.2,
      committedOrReservedUsd: 2.5,
      failedPaidUsd: 0.3,
      paidJobs: 4,
      providerBlocked: false,
      providerBlockReason: null,
      remainingSessionUsd: 7.5,
      reservedPaidUsd: 1.3,
      sessionBudgetUsd: 10,
      totalJobs: 5,
      updatedAt: "2026-07-06T12:00:00.000Z",
    });
  });

  it("marks provider spend-cap errors as blocked", () => {
    const summary = summarizeAiVideoBudget([
      {
        ...paidJob("error", 1),
        error:
          "Google AI video request failed with 429: spending cap exceeded.",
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
        { ...paidJob("error", 1), error },
      ]);

      expect(summary.providerBlocked).toBe(true);
      expect(summary.providerBlockReason).toBe("spend-cap");
    }
  });

  it("uses the stricter limit from run budget and session remainder", () => {
    const summary = summarizeAiVideoBudget([paidJob("completed", 8.8)]);

    expect(availablePaidAiBudgetUsd(5, summary)).toBe(1.2);
    expect(
      paidAiBudgetExceeded({
        budget: summary,
        estimatedCostUsd: 1.3,
        runBudgetUsd: 5,
      }),
    ).toBe(true);
    expect(
      paidAiBudgetExceeded({
        budget: summary,
        estimatedCostUsd: 1.1,
        runBudgetUsd: 5,
      }),
    ).toBe(false);
  });
});

function paidJob(
  status: AiVideoJobStatus["status"],
  estimatedCostUsd: number,
): Pick<AiVideoJobStatus, "error" | "estimatedCostUsd" | "mock" | "status"> {
  return {
    estimatedCostUsd,
    mock: false,
    status,
  };
}
