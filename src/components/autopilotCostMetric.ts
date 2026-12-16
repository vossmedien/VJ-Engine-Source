import type { Messages } from "../i18n";

type AutopilotCostMetricInput = {
  budgetUsd?: number;
  eventMock: boolean;
  messages: Messages;
  totalAiCost: number;
};

type AutopilotCostMetric = {
  label: string;
  value: string;
};

export function buildAutopilotCostMetric({
  budgetUsd,
  eventMock,
  messages,
  totalAiCost,
}: AutopilotCostMetricInput): AutopilotCostMetric {
  if (eventMock) {
    return {
      label: messages.operations.autopilotFreeCostLabel,
      value: messages.operations.autopilotFreeCostValue,
    };
  }

  const cost = `$${totalAiCost.toFixed(2)}`;
  const budget =
    typeof budgetUsd === "number" ? ` / $${budgetUsd.toFixed(2)}` : "";

  return {
    label: messages.operations.eventCost,
    value: `${cost}${budget}`,
  };
}
