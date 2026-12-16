import { useRef } from "react";
import type { Messages } from "../i18n";
import { useModalDialog } from "./useModalDialog";

export function QueueResetDialog({
  messages,
  onCancel,
  onConfirm,
}: {
  messages: Messages;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useModalDialog<HTMLElement>({
    initialFocusRef: cancelButtonRef,
    onClose: onCancel,
  });

  return (
    <div
      className="delete-dialog-backdrop"
      role="presentation"
      onClick={onCancel}
    >
      <section
        aria-labelledby="reset-dialog-title"
        aria-modal="true"
        className="delete-dialog"
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="reset-dialog-title">{messages.queue.newSession}</h2>
        <p>{messages.queue.newSessionConfirm}</p>
        <div className="delete-dialog-actions">
          <button className="danger" type="button" onClick={onConfirm}>
            {messages.queue.newSession}
          </button>
          <button ref={cancelButtonRef} type="button" onClick={onCancel}>
            {messages.queue.cancel}
          </button>
        </div>
      </section>
    </div>
  );
}
