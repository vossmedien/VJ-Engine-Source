import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";

export function RemoteButton({
  ariaLabel,
  danger = false,
  disabled = false,
  icon,
  label,
  onClick,
  pending = false,
  primary = false,
}: {
  ariaLabel?: string;
  danger?: boolean;
  disabled?: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void | Promise<unknown>;
  pending?: boolean;
  primary?: boolean;
}) {
  return (
    <button
      aria-label={ariaLabel ?? label}
      className={primary ? "primary" : danger ? "danger" : ""}
      disabled={disabled || pending}
      title={ariaLabel ?? label}
      type="button"
      onClick={() => void onClick()}
    >
      {pending ? <Loader2 className="spin-icon" size={18} /> : icon}
      <span>{label}</span>
    </button>
  );
}

export function RemoteSlider({
  formatValue = (value) => String(Math.round(value * 100)),
  label,
  max = 1,
  min = 0,
  onChange,
  step = 0.01,
  value,
}: {
  formatValue?: (value: number) => string;
  label: string;
  max?: number;
  min?: number;
  onChange: (value: number) => void | Promise<unknown>;
  step?: number;
  value: number;
}) {
  return (
    <label className="remote-range">
      <span>
        {label} {formatValue(value)}
      </span>
      <input
        max={max}
        min={min}
        step={step}
        type="range"
        value={value}
        onChange={(event) => void onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

export function RemoteStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="remote-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
