import type { Messages } from "../i18n";
import type { RuntimeHealthIssue } from "../lib/hardening";

export type HardeningIssueCopy = {
  id: string;
  level: RuntimeHealthIssue["level"];
  message: string;
};

export function hardeningIssueCopy(
  issue: RuntimeHealthIssue,
  messages: Messages,
): HardeningIssueCopy {
  return {
    id: issue.id,
    level: issue.level,
    message: friendlyIssueMessage(issue, messages),
  };
}

export function friendlyIssueMessage(
  issue: RuntimeHealthIssue,
  messages: Messages,
): string {
  if (issue.id === "output-window-closed") {
    return messages.hardening.outputWindowClosed;
  }

  if (issue.id === "worker-error-jobs") {
    return messages.hardening.workerJobsFailed;
  }

  return issue.message;
}
