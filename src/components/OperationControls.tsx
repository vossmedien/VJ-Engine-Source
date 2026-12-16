import type { Messages } from "../i18n";
import { useRef, type KeyboardEvent, type ReactNode } from "react";

export type OperationTabItem<TTab extends string> = {
  id: TTab;
  icon: ReactNode;
  label: string;
};

export function OperationTabs<TTab extends string>({
  activeTab,
  ariaLabel,
  items,
  onChange,
}: {
  activeTab: TTab;
  ariaLabel: string;
  items: Array<OperationTabItem<TTab>>;
  onChange: (tab: TTab) => void;
}) {
  const tabRefs = useRef(new Map<TTab, HTMLButtonElement>());
  const moveFocus = (index: number) => {
    if (!items.length) return;
    const item = items[(index + items.length) % items.length];

    if (!item) return;
    onChange(item.id);
    tabRefs.current.get(item.id)?.focus();
  };
  const onTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveFocus(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveFocus(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveFocus(0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveFocus(items.length - 1);
    }
  };

  return (
    <div
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      className="operations-tabs"
      role="tablist"
    >
      {items.map((tab, index) => (
        <button
          aria-selected={activeTab === tab.id}
          className={
            activeTab === tab.id ? "operations-tab active" : "operations-tab"
          }
          key={tab.id}
          ref={(element) => {
            if (element) tabRefs.current.set(tab.id, element);
            else tabRefs.current.delete(tab.id);
          }}
          role="tab"
          tabIndex={activeTab === tab.id ? 0 : -1}
          type="button"
          onClick={() => onChange(tab.id)}
          onKeyDown={(event) => onTabKeyDown(event, index)}
        >
          {tab.icon}
          <span>{tab.label}</span>
        </button>
      ))}
    </div>
  );
}

export function OperationMetric({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <span className="operations-metric">
      <em>{label}</em>
      <strong>{value}</strong>
    </span>
  );
}

export function NumberField({
  label,
  max,
  min,
  onChange,
  step,
  value,
}: {
  label: string;
  max: number;
  min: number;
  onChange: (value: number) => void;
  step?: number;
  value: number;
}) {
  return (
    <label className="operations-field">
      <span>{label}</span>
      <input
        max={max}
        min={min}
        step={step}
        type="number"
        value={value}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

export function TextField({
  label,
  onChange,
  value,
  wide,
}: {
  label: string;
  onChange: (value: string) => void;
  value: string;
  wide?: boolean;
}) {
  return (
    <label
      className={
        wide ? "operations-field operations-field-wide" : "operations-field"
      }
    >
      <span>{label}</span>
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}

export function SelectField<TValue extends string>({
  label,
  onChange,
  options,
  value,
}: {
  label: string;
  onChange: (value: TValue) => void;
  options: Array<{ label: string; value: TValue }>;
  value: TValue;
}) {
  return (
    <label className="operations-field">
      <span>{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.currentTarget.value as TValue)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function JobSummary({
  label,
  status,
  statusLabels,
}: {
  label: string;
  status?: keyof Messages["operations"]["status"];
  statusLabels: Messages["operations"]["status"];
}) {
  return (
    <div className="operations-job">
      <span>{label}</span>
      <strong>{status ? statusLabels[status] : "--"}</strong>
    </div>
  );
}
