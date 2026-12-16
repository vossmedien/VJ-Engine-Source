import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { QueueResetDialog } from "./QueueResetDialog";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

describe("QueueResetDialog accessibility", () => {
  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    vi.useRealTimers();
  });

  it("focuses safely, traps Tab, closes with Escape, and restores focus", () => {
    vi.useFakeTimers();
    const onCancel = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root?.render(<DialogHarness onCancel={onCancel} />));

    const trigger = buttonWithText(container, "Open dialog");
    trigger.focus();
    act(() => trigger.click());
    act(() => vi.runOnlyPendingTimers());

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
    const cancel = buttonWithText(container, de.queue.cancel);
    const confirm = buttonWithText(container, de.queue.newSession);

    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(cancel);

    act(() => {
      cancel.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
      );
    });
    expect(document.activeElement).toBe(confirm);

    act(() => {
      confirm.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          key: "Tab",
          shiftKey: true,
        }),
      );
    });
    expect(document.activeElement).toBe(cancel);

    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }),
      );
    });

    expect(onCancel).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

function DialogHarness({ onCancel }: { onCancel: () => void }) {
  const [open, setOpen] = useState(false);
  const close = () => {
    onCancel();
    setOpen(false);
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open dialog
      </button>
      {open ? (
        <QueueResetDialog
          messages={de}
          onCancel={close}
          onConfirm={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function buttonWithText(
  rootElement: HTMLElement,
  label: string,
): HTMLButtonElement {
  const button = [...rootElement.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Button not found: ${label}`);
  }

  return button;
}
