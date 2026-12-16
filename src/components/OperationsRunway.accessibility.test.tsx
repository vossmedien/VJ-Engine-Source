import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import type { OperationsTabId } from "./operationTabs";
import { OperationsRunway } from "./OperationsRunway";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

describe("OperationsRunway accessibility", () => {
  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  it("keeps only tabs in the tablist and supports roving keyboard focus", () => {
    const onChange = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => root?.render(<RunwayHarness onChange={onChange} />));

    const tablist = container.querySelector<HTMLElement>('[role="tablist"]');
    const tabs = [
      ...(tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []),
    ];

    expect(tablist?.getAttribute("aria-label")).toBe(de.operations.title);
    expect(tablist?.getAttribute("aria-orientation")).toBe("horizontal");
    expect(
      [...(tablist?.children ?? [])].every(
        (element) => element.getAttribute("role") === "tab",
      ),
    ).toBe(true);
    expect(tablist?.querySelector(".operations-runway-cancel")).toBeNull();
    expect(
      container.querySelectorAll(".operations-runway-cancel"),
    ).toHaveLength(2);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);

    tabs[0]?.focus();
    pressKey(tabs[0], "ArrowRight");
    expect(onChange).toHaveBeenLastCalledWith("upload");
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);

    pressKey(tabs[1], "End");
    expect(onChange).toHaveBeenLastCalledWith("ai");
    expect(document.activeElement).toBe(tabs[2]);

    pressKey(tabs[2], "Home");
    expect(onChange).toHaveBeenLastCalledWith("autopilot");
    expect(document.activeElement).toBe(tabs[0]);

    pressKey(tabs[0], "ArrowLeft");
    expect(onChange).toHaveBeenLastCalledWith("ai");
    expect(document.activeElement).toBe(tabs[2]);
  });
});

function RunwayHarness({
  onChange,
}: {
  onChange: (id: OperationsTabId) => void;
}) {
  const [activeTab, setActiveTab] = useState<OperationsTabId>("autopilot");

  return (
    <OperationsRunway
      activeSourceCount={2}
      activeTab={activeTab}
      aiRunning
      autopilotClipCount={45}
      discoveryRunning
      eventRunning={false}
      latestAiJob={null}
      latestEventRun={null}
      latestRun={null}
      messages={de}
      uploadSession={null}
      onCancelAi={() => undefined}
      onCancelAutopilot={() => undefined}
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
