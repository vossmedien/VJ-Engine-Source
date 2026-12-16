import { AlertTriangle, CheckCircle2, Loader2, X } from "lucide-react";
import type { Messages } from "../i18n";
import type {
  OperationFeedback,
  OperationFeedbackTone,
} from "./operationFeedbackLogic";

export function OperationFeedbackList({
  feedbackItems,
  messages,
  onDismiss,
}: {
  feedbackItems: OperationFeedback[];
  messages: Messages;
  onDismiss: (id: string) => void;
}) {
  if (!feedbackItems.length) {
    return null;
  }

  return (
    <div
      aria-label={messages.operations.feedback.title}
      aria-live="polite"
      className="operations-feedback"
    >
      {feedbackItems.map((item) => (
        <div className={`operations-alert ${item.tone}`} key={item.id}>
          <FeedbackIcon tone={item.tone} />
          <span>
            <strong>{item.title}</strong>
            <em>{item.detail}</em>
          </span>
          <button
            aria-label={messages.operations.feedback.dismiss}
            title={messages.operations.feedback.dismiss}
            type="button"
            onClick={() => onDismiss(item.id)}
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

function FeedbackIcon({ tone }: { tone: OperationFeedbackTone }) {
  if (tone === "success") {
    return <CheckCircle2 size={17} />;
  }

  if (tone === "error") {
    return <AlertTriangle size={17} />;
  }

  return <Loader2 className="spin-icon" size={17} />;
}
