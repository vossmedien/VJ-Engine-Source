import type { RuntimeStatus } from "../lib/runtime";
import { formatMessage, type Messages } from "../i18n";

const pathLabels = {
  root: "Root",
  cache: "Cache",
  logs: "Logs",
  temp: "Temp",
} as const;

type RuntimePathKey = keyof typeof pathLabels;

export function RuntimePathTable({
  status,
  messages,
}: {
  status: RuntimeStatus;
  messages: Messages;
}) {
  if (status.mode === "unavailable") {
    return (
      <p className="muted">
        {status.error
          ? formatMessage(messages.runtime.bridgeUnavailableWithError, {
              error: status.error,
            })
          : messages.runtime.bridgeUnavailable}
      </p>
    );
  }

  const rows = Object.entries(pathLabels).map(([key, label]) => ({
    key: key as RuntimePathKey,
    label,
    value: status.paths[key as RuntimePathKey],
  }));

  return (
    <div className="path-table">
      {rows.map((row) => (
        <div className="path-row" key={row.key}>
          <span>{row.label}</span>
          <code>{row.value}</code>
        </div>
      ))}
      <div className="path-row">
        <span>Electron</span>
        <code>{status.versions.electron}</code>
      </div>
      <div className="path-row">
        <span>Node</span>
        <code>{status.versions.node}</code>
      </div>
    </div>
  );
}
