import type { Messages } from "../i18n";

export type AutopilotReadiness = {
  detail: string;
  title: string;
  tone: "busy" | "ready" | "warn";
};

export type AutopilotReadinessInput = {
  activeSourceCount: number;
  budgetExceeded: boolean;
  costConfirmed: boolean;
  estimatedCostLabel: string;
  messages: Messages;
  needsCostConfirmation: boolean;
  plannedClipCount: number;
  providersLoaded: boolean;
  running: boolean;
};

export function buildAutopilotReadiness({
  activeSourceCount,
  budgetExceeded,
  costConfirmed,
  estimatedCostLabel,
  messages,
  needsCostConfirmation,
  plannedClipCount,
  providersLoaded,
  running,
}: AutopilotReadinessInput): AutopilotReadiness {
  if (!providersLoaded) {
    return {
      detail: messages.operations.autopilotReadinessLoadingDetail,
      title: messages.operations.autopilotReadinessLoadingTitle,
      tone: "busy",
    };
  }

  if (running) {
    return {
      detail: messages.operations.autopilotReadinessRunningDetail,
      title: messages.operations.autopilotReadinessRunningTitle,
      tone: "busy",
    };
  }

  if (activeSourceCount <= 0) {
    return {
      detail: messages.operations.autopilotReadinessSourceDetail,
      title: messages.operations.autopilotReadinessSourceTitle,
      tone: "warn",
    };
  }

  if (budgetExceeded) {
    return {
      detail: messages.operations.autopilotReadinessBudgetDetail,
      title: messages.operations.autopilotReadinessBudgetTitle,
      tone: "warn",
    };
  }

  if (needsCostConfirmation && !costConfirmed) {
    return {
      detail: formatReadinessText(
        messages.operations.autopilotReadinessCostDetail,
        { cost: estimatedCostLabel },
      ),
      title: messages.operations.autopilotReadinessCostTitle,
      tone: "warn",
    };
  }

  return {
    detail: formatReadinessText(
      messages.operations.autopilotReadinessReadyDetail,
      {
        clips: plannedClipCount,
        cost: estimatedCostLabel,
        sources: activeSourceCount,
      },
    ),
    title: messages.operations.autopilotReadinessReadyTitle,
    tone: "ready",
  };
}

function formatReadinessText(
  template: string,
  values: Record<string, number | string>,
): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}
