import { ExternalLink } from "lucide-react";
import type { Messages } from "../i18n";

const GOOGLE_AI_BILLING_URL = "https://ai.studio/billing";

type AiBudgetSummaryCardProps = {
  budget: AiVideoBudgetSummary | null;
  messages: Messages;
};

export function AiBudgetSummaryCard({
  budget,
  messages,
}: AiBudgetSummaryCardProps) {
  if (!budget) {
    return null;
  }

  const usedRatio = budget.sessionBudgetUsd
    ? budget.committedOrReservedUsd / budget.sessionBudgetUsd
    : 0;
  const progress = Math.max(0, Math.min(100, usedRatio * 100));

  return (
    <section
      className="ai-budget-summary"
      aria-label={messages.operations.aiCost}
    >
      <div className="ai-budget-summary-main">
        <span>{messages.operations.aiBudgetLedgerLabel}</span>
        <strong>
          ${budget.remainingSessionUsd.toFixed(2)} / $
          {budget.sessionBudgetUsd.toFixed(2)}
        </strong>
        <small>{messages.operations.aiBudgetLedgerHint}</small>
      </div>
      <div className="ai-budget-bar" aria-hidden="true">
        <span style={{ width: `${progress}%` }} />
      </div>
      <div className="ai-budget-summary-grid">
        <span>
          <em>{messages.operations.status.completed}</em>
          <strong>${budget.completedPaidUsd.toFixed(2)}</strong>
        </span>
        <span>
          <em>
            {messages.operations.status.running}/
            {messages.operations.status.queued}
          </em>
          <strong>${budget.reservedPaidUsd.toFixed(2)}</strong>
        </span>
        <span>
          <em>{messages.operations.status.error}</em>
          <strong>${budget.failedPaidUsd.toFixed(2)}</strong>
        </span>
        <span>
          <em>{messages.operations.latestAiJob}</em>
          <strong>{budget.paidJobs}</strong>
        </span>
      </div>
      {budget.providerBlocked ? (
        <div className="ai-budget-provider-block" role="status">
          <strong>{messages.operations.aiProviderSpendCapTitle}</strong>
          <span>{messages.operations.aiProviderSpendCapDetail}</span>
          <a href={GOOGLE_AI_BILLING_URL} rel="noreferrer" target="_blank">
            <ExternalLink aria-hidden="true" size={14} />
            <span>{messages.operations.aiProviderBillingAction}</span>
          </a>
        </div>
      ) : null}
    </section>
  );
}
