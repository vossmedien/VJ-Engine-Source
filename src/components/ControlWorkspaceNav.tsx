import { useRef, type KeyboardEvent, type ReactNode } from "react";

export type WorkspaceNavItem<Id extends string = string> = {
  id: Id;
  label: string;
  description: string;
  meta: string;
  metaTone?: "neutral" | "ok" | "warn";
  icon: ReactNode;
};

export function WorkspaceNav<Id extends string>({
  activeWorkspace,
  items,
  label,
  onChange,
}: {
  activeWorkspace: Id;
  items: WorkspaceNavItem<Id>[];
  label: string;
  onChange: (workspace: Id) => void;
}) {
  const tabRefs = useRef(new Map<Id, HTMLButtonElement>());
  const moveFocus = (index: number) => {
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
    <nav
      className="workspace-nav"
      aria-label={label}
      aria-orientation="horizontal"
      role="tablist"
    >
      {items.map((item, index) => (
        <button
          aria-controls="workspace-panel"
          aria-selected={item.id === activeWorkspace}
          className={
            item.id === activeWorkspace
              ? "workspace-tab active"
              : "workspace-tab"
          }
          id={`workspace-tab-${item.id}`}
          key={item.id}
          ref={(element) => {
            if (element) tabRefs.current.set(item.id, element);
            else tabRefs.current.delete(item.id);
          }}
          onClick={() => onChange(item.id)}
          onKeyDown={(event) => onTabKeyDown(event, index)}
          role="tab"
          tabIndex={item.id === activeWorkspace ? 0 : -1}
          type="button"
        >
          {item.icon}
          <span>
            <strong>{item.label}</strong>
            <em data-tone={item.metaTone ?? "neutral"}>{item.meta}</em>
          </span>
        </button>
      ))}
    </nav>
  );
}
