import { Loader2, XCircle } from "lucide-react";
import type { Messages } from "../i18n";
import { OperationActivityList } from "./OperationActivityList";
import type { OperationActivityItem } from "./operationActivity";

type OperationsActivityPanelProps = {
  cancellingAll: boolean;
  cancellingId: string;
  items: OperationActivityItem[];
  messages: Messages;
  recentItems?: OperationActivityItem[];
  onCancel: (item: OperationActivityItem) => void;
  onCancelAll: () => void;
};

export function OperationsActivityPanel({
  cancellingAll,
  cancellingId,
  items,
  messages,
  recentItems = [],
  onCancel,
  onCancelAll,
}: OperationsActivityPanelProps) {
  if (!items.length && !recentItems.length) {
    return null;
  }

  const cancelAllLabel = cancellingAll
    ? messages.operations.cancelAllRunsPending
    : messages.operations.cancelAllRuns;

  return (
    <section className="operations-block operations-activity-card">
      {items.length ? (
        <>
          <div className="operations-activity-heading">
            <h3>{messages.operations.activeOperations}</h3>
            <button
              aria-busy={cancellingAll}
              className="ops-button secondary danger compact"
              disabled={cancellingAll}
              type="button"
              onClick={onCancelAll}
            >
              {cancellingAll ? (
                <Loader2 className="spin-icon" size={16} />
              ) : (
                <XCircle size={16} />
              )}
              <span>{cancelAllLabel}</span>
            </button>
          </div>
          <OperationActivityList
            cancellingId={cancellingId}
            disabled={cancellingAll}
            emptyLabel={messages.operations.noActiveOperations}
            items={items}
            messages={messages}
            onCancel={onCancel}
          />
        </>
      ) : null}
      {recentItems.length ? (
        <div className="operation-activity-section">
          <h3>{messages.operations.recentOperations}</h3>
          <OperationActivityList
            emptyLabel={messages.operations.noRecentOperations}
            items={recentItems}
            messages={messages}
          />
        </div>
      ) : null}
    </section>
  );
}
