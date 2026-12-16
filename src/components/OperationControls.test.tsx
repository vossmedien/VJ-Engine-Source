import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OperationTabs } from "./OperationControls";

type TestTab = "first" | "second" | "third";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

describe("OperationTabs accessibility", () => {
  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  it("exposes a named horizontal tablist with roving keyboard focus", () => {
    const onChange = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => root?.render(<TabsHarness onChange={onChange} />));

    const tablist = container.querySelector<HTMLElement>('[role="tablist"]');
    const tabs = [
      ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ];

    expect(tablist?.getAttribute("aria-label")).toBe("Workflow");
    expect(tablist?.getAttribute("aria-orientation")).toBe("horizontal");
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);

    tabs[0]?.focus();
    pressKey(tabs[0], "ArrowRight");
    expect(onChange).toHaveBeenLastCalledWith("second");
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);

    pressKey(tabs[1], "End");
    expect(onChange).toHaveBeenLastCalledWith("third");
    expect(document.activeElement).toBe(tabs[2]);

    pressKey(tabs[2], "Home");
    expect(onChange).toHaveBeenLastCalledWith("first");
    expect(document.activeElement).toBe(tabs[0]);

    pressKey(tabs[0], "ArrowLeft");
    expect(onChange).toHaveBeenLastCalledWith("third");
    expect(document.activeElement).toBe(tabs[2]);
  });
});

function TabsHarness({ onChange }: { onChange: (id: TestTab) => void }) {
  const [activeTab, setActiveTab] = useState<TestTab>("first");
  const items = [
    { id: "first" as const, icon: <span />, label: "First" },
    { id: "second" as const, icon: <span />, label: "Second" },
    { id: "third" as const, icon: <span />, label: "Third" },
  ];

  return (
    <OperationTabs
      activeTab={activeTab}
      ariaLabel="Workflow"
      items={items}
      onChange={(id) => {
        setActiveTab(id);
        onChange(id);
      }}
    />
  );
}

function pressKey(target: HTMLButtonElement | undefined, key: string) {
  act(() => {
    target?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));
  });
}
