import { Loader2, XCircle } from "lucide-react";
import type { Messages } from "../i18n";
import {
  isActiveOperation,
  type OperationActivityItem,
} from "./operationActivity";

type OperationActivityListProps = {
  cancellingId?: string;
  disabled?: boolean;
  emptyLabel: string;
  items: OperationActivityItem[];
  messages: Messages;
  onCancel?: (item: OperationActivityItem) => void;
};

export function OperationActivityList({
  cancellingId = "",
  disabled = false,
  emptyLabel,
  items,
  messages,
  onCancel,
}: OperationActivityListProps) {
  if (!items.length) {
    return <p className="operation-activity-empty">{emptyLabel}</p>;
  }

  return (
    <div className="operation-activity-list">
      {items.map((item) => {
        const cancellable = Boolean(onCancel) && isActiveOperation(item);
        const cancelling = cancellingId === item.id;
        const cancelLabel = cancelling
          ? messages.operations.cancelRunPending
          : messages.operations.cancelRun;

        return (
          <article className="operation-activity-row" key={item.id}>
            <div className="operation-activity-main">
              <strong>{item.title}</strong>
              <span>
                {messages.operations.status[item.status]} · {item.detail}
              </span>
              {typeof item.progress === "number" ? (
                <span
                  aria-label={item.detail}
                  className="operation-activity-progress"
                  role="progressbar"
                  aria-valuemax={100}
                  aria-valuemin={0}
                  aria-valuenow={Math.round(item.progress * 100)}
                >
                  <span style={{ width: `${item.progress * 100}%` }} />
                </span>
              ) : null}
            </div>
            {cancellable ? (
              <button
                aria-busy={cancelling}
                aria-label={`${cancelLabel}: ${item.title}`}
                className={
                  cancelling
                    ? "operation-activity-cancel cancelling"
                    : "operation-activity-cancel"
                }
                disabled={disabled || cancelling}
                title={cancelLabel}
                type="button"
                onClick={() => onCancel?.(item)}
              >
                {cancelling ? (
                  <Loader2 className="spin-icon" size={16} />
                ) : (
                  <XCircle size={16} />
                )}
                <span>{cancelLabel}</span>
              </button>
            ) : (
              <span className={`operation-activity-status ${item.status}`}>
                {messages.operations.status[item.status]}
              </span>
            )}
          </article>
        );
      })}
    </div>
  );
}
