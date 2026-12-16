import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceNav } from "./ControlWorkspaceNav";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

describe("WorkspaceNav", () => {
  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  it("exposes horizontal tabs with roving focus and arrow navigation", () => {
    const onChange = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => root?.render(<WorkspaceNavHarness onChange={onChange} />));

    const tablist = container.querySelector('[role="tablist"]');
    const tabs = [
      ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ];

    expect(tablist?.getAttribute("aria-orientation")).toBe("horizontal");
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);

    tabs[0]?.focus();
    act(() => {
      tabs[0]?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }),
      );
    });

    expect(onChange).toHaveBeenLastCalledWith("library");
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);

    act(() => {
      tabs[1]?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "End" }),
      );
    });

    expect(onChange).toHaveBeenLastCalledWith("sets");
    expect(document.activeElement).toBe(tabs[2]);
  });
});

function WorkspaceNavHarness({
  onChange,
}: {
  onChange: (id: "live" | "library" | "sets") => void;
}) {
  const [active, setActive] = useState<"live" | "library" | "sets">("live");
  const items = [
    {
      id: "live" as const,
      label: "Live",
      description: "Live performance",
      meta: "Ready",
      icon: <span />,
    },
    {
      id: "library" as const,
      label: "Library",
      description: "Existing media",
      meta: "12",
      icon: <span />,
    },
    {
      id: "sets" as const,
      label: "Event Sets",
      description: "Event workflow",
      meta: "Offline",
      icon: <span />,
    },
  ];

  return (
    <WorkspaceNav
      activeWorkspace={active}
      items={items}
      label="Workspaces"
      onChange={(id) => {
        setActive(id);
        onChange(id);
      }}
    />
  );
}
