import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import { buildAutopilotCostMetric } from "./autopilotCostMetric";

describe("buildAutopilotCostMetric", () => {
  it("labels AI test mode as free instead of showing $0.00", () => {
    const metric = buildAutopilotCostMetric({
      eventMock: true,
      messages: de,
      totalAiCost: 0,
    });

    expect(metric).toEqual({
      label: de.operations.autopilotFreeCostLabel,
      value: de.operations.autopilotFreeCostValue,
    });
  });

  it("shows paid AI cost with an optional budget", () => {
    const metric = buildAutopilotCostMetric({
      budgetUsd: 10,
      eventMock: false,
      messages: de,
      totalAiCost: 4,
    });

    expect(metric).toEqual({
      label: de.operations.eventCost,
      value: "$4.00 / $10.00",
    });
  });
});
