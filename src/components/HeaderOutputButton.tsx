import { MonitorUp, Square } from "lucide-react";
import type { Messages } from "../i18n";

type HeaderOutputButtonProps = {
  messages: Messages;
  outputOpen: boolean;
  selectedDisplayId?: number;
  closeOutput: () => void;
  openOutput: (displayId?: number) => void;
};

export function HeaderOutputButton({
  closeOutput,
  messages,
  openOutput,
  outputOpen,
  selectedDisplayId,
}: HeaderOutputButtonProps) {
  const label = outputOpen
    ? messages.controls.closeOutput
    : messages.controls.openOutput;

  return (
    <button
      className={outputOpen ? "icon-button danger" : "icon-button primary"}
      type="button"
      onClick={() =>
        outputOpen ? closeOutput() : openOutput(selectedDisplayId)
      }
      title={label}
    >
      {outputOpen ? <Square size={18} /> : <MonitorUp size={18} />}
      <span>{label}</span>
    </button>
  );
}
