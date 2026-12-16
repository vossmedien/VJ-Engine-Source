import { ListPlus, Loader2, XCircle } from "lucide-react";
import type { Messages } from "../i18n";
import type { AutopilotReadiness } from "./autopilotReadiness";

type RemoteAutopilotStartPanelProps = {
  canStart: boolean;
  cancelling: boolean;
  costConfirmation?: {
    checked: boolean;
    label: string;
    onChange: (checked: boolean) => void;
  };
  messages: Messages;
  providersLoaded: boolean;
  readiness: AutopilotReadiness;
  running: boolean;
  onCancel: () => void;
  onStart: () => void;
};

export function RemoteAutopilotStartPanel({
  canStart,
  cancelling,
  costConfirmation,
  messages,
  onCancel,
  onStart,
  providersLoaded,
  readiness,
  running,
}: RemoteAutopilotStartPanelProps) {
  return (
    <section className={`remote-autopilot-start ${readiness.tone}`}>
      <div className="remote-autopilot-start-status">
        <span>{messages.operations.autopilotReadinessTitle}</span>
        <strong>{readiness.title}</strong>
        <em>{readiness.detail}</em>
      </div>
      {costConfirmation ? (
        <label className="remote-toggle remote-cost-confirm remote-autopilot-cost-confirm">
          <input
            checked={costConfirmation.checked}
            type="checkbox"
            onChange={(event) =>
              costConfirmation.onChange(event.currentTarget.checked)
            }
          />
          <span>{costConfirmation.label}</span>
        </label>
      ) : null}
      <div className="remote-action-grid remote-autopilot-actions">
        <button
          className={running || !providersLoaded ? "pending" : "primary"}
          disabled={!canStart}
          type="button"
          onClick={onStart}
        >
          {running || !providersLoaded ? (
            <Loader2 className="spin-icon" size={18} />
          ) : (
            <ListPlus size={18} />
          )}
          <span>
            {running
              ? messages.operations.eventGenerating
              : providersLoaded
                ? messages.operations.eventGenerate
                : messages.operations.autopilotLoadingSources}
          </span>
        </button>
        {running ? (
          <button
            aria-busy={cancelling}
            className={cancelling ? "danger cancelling" : "danger"}
            disabled={cancelling}
            type="button"
            onClick={onCancel}
          >
            {cancelling ? (
              <Loader2 className="spin-icon" size={18} />
            ) : (
              <XCircle size={18} />
            )}
            <span>
              {cancelling
                ? messages.operations.cancelRunPending
                : messages.operations.cancelRun}
            </span>
          </button>
        ) : null}
      </div>
    </section>
  );
}
