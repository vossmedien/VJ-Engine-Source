import type { RuntimeStatusMode } from "../lib/runtime";
import type { Messages } from "../i18n";

export function StatusPill({
  mode,
  messages,
}: {
  mode: RuntimeStatusMode;
  messages: Messages;
}) {
  return (
    <span className={`status-pill status-pill-${mode}`}>
      {messages.runtimeMode[mode]}
    </span>
  );
}
