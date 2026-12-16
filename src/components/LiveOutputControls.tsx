import { memo } from "react";
import type { Messages } from "../i18n";

export type LiveOutputDisplay = {
  id: number;
  label: string;
  width: number;
  height: number;
};

type LiveOutputControlsProps = {
  displays: LiveOutputDisplay[];
  messages: Messages;
  selectedDisplayId: number;
  onSelectedDisplayChange: (displayId: number) => void;
};

export const LiveOutputControls = memo(function LiveOutputControls({
  displays,
  messages,
  onSelectedDisplayChange,
  selectedDisplayId,
}: LiveOutputControlsProps) {
  const selectedDisplay =
    displays.find((display) => display.id === selectedDisplayId) ?? displays[0];

  return (
    <div className="live-output-controls">
      <label className="live-output-display">
        <span>{messages.runtime.outputDisplay}</span>
        <select
          id="live-output-display"
          name="live-output-display"
          value={selectedDisplay?.id ?? 0}
          onChange={(event) =>
            onSelectedDisplayChange(Number(event.currentTarget.value))
          }
        >
          {displays.map((display) => (
            <option key={display.id} value={display.id}>
              {display.label} · {display.width}x{display.height}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
});
