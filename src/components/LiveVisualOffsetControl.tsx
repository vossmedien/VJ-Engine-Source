import { SlidersHorizontal } from "lucide-react";
import type { Messages } from "../i18n";

export function LiveVisualOffsetControl({
  messages,
  offsetMs,
  onChange,
}: {
  messages: Messages;
  offsetMs: number;
  onChange: (offsetMs: number) => void;
}) {
  return (
    <label className="offset-control live-offset-control">
      <span>
        <SlidersHorizontal size={15} />
        {messages.beatClock.visualOffset}
      </span>
      <input
        id="live-visual-offset"
        name="live-visual-offset"
        max="500"
        min="-500"
        step="5"
        type="range"
        value={offsetMs}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
      <strong>{offsetMs}ms</strong>
    </label>
  );
}
