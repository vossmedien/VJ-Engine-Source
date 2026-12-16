import { useRef } from "react";
import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import { useModalDialog } from "./useModalDialog";

export function QueueDeleteDialog({
  clip,
  messages,
  onCancel,
  onDeleteLibrary,
  onRemovePlaylist,
}: {
  clip: MediaClip;
  messages: Messages;
  onCancel: () => void;
  onDeleteLibrary: () => void;
  onRemovePlaylist: () => void;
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
        aria-labelledby="delete-dialog-title"
        aria-modal="true"
        className="delete-dialog"
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="delete-dialog-title">{messages.queue.deleteDialogTitle}</h2>
        <p>{messages.queue.deleteDialogBody}</p>
        <strong>{clip.title}</strong>
        <div className="delete-dialog-actions">
          <button type="button" onClick={onRemovePlaylist}>
            {messages.queue.deleteOnlyPlaylist}
          </button>
          <button className="danger" type="button" onClick={onDeleteLibrary}>
            {messages.queue.deleteFromLibrary}
          </button>
          <button ref={cancelButtonRef} type="button" onClick={onCancel}>
            {messages.queue.cancel}
          </button>
        </div>
      </section>
    </div>
  );
}
