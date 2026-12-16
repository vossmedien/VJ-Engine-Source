export function MetricValue({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <span>
      <em>{label}</em>
      <strong>{value}</strong>
    </span>
  );
}
