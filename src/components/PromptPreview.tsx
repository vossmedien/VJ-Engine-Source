export type PromptPreviewItem = {
  label: string;
  value: string;
};

type PromptPreviewProps = {
  hint: string;
  items: PromptPreviewItem[];
  title: string;
  variant: "desktop" | "remote";
};

export function PromptPreview({
  hint,
  items,
  title,
  variant,
}: PromptPreviewProps) {
  const className = `prompt-preview prompt-preview-${variant}`;

  return (
    <details className={className}>
      <summary>
        <span>{title}</span>
        <em>{hint}</em>
      </summary>
      <div className="prompt-preview-items">
        {items.map((item) => (
          <section key={item.label}>
            <strong>{item.label}</strong>
            <p>{item.value}</p>
          </section>
        ))}
      </div>
    </details>
  );
}
