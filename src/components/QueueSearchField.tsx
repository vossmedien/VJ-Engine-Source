import { Search, X } from "lucide-react";

type QueueSearchFieldProps = {
  clearLabel: string;
  label: string;
  onChange: (value: string) => void;
  value: string;
};

export function QueueSearchField({
  clearLabel,
  label,
  onChange,
  value,
}: QueueSearchFieldProps) {
  return (
    <label className="queue-search">
      <Search size={16} />
      <input
        aria-label={label}
        placeholder={label}
        type="search"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {value ? (
        <button
          aria-label={clearLabel}
          title={clearLabel}
          type="button"
          onClick={() => onChange("")}
        >
          <X size={15} />
        </button>
      ) : null}
    </label>
  );
}
