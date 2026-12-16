import { AlertTriangle } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import { useModalDialog } from "./useModalDialog";

export type LibraryDialogState =
  | { kind: "create-folder"; initialValue: string }
  | {
      kind: "rename-folder";
      folder: LibraryFolder;
      initialValue: string;
    }
  | { kind: "rename-clip"; clip: MediaClip; initialValue: string }
  | { kind: "delete-clip"; clip: MediaClip };

type LibraryDialogsProps = {
  dialog: LibraryDialogState | null;
  messages: Messages;
  pending: boolean;
  onCancel: () => void;
  onDelete: (clip: MediaClip) => void;
  onSubmitName: (
    dialog: Exclude<LibraryDialogState, { kind: "delete-clip" }>,
    value: string,
  ) => void;
};

export function LibraryDialogs({
  dialog,
  messages,
  pending,
  onCancel,
  onDelete,
  onSubmitName,
}: LibraryDialogsProps) {
  if (!dialog) {
    return null;
  }

  return (
    <LibraryDialogForm
      key={libraryDialogKey(dialog)}
      dialog={dialog}
      messages={messages}
      pending={pending}
      onCancel={onCancel}
      onDelete={onDelete}
      onSubmitName={onSubmitName}
    />
  );
}

function LibraryDialogForm({
  dialog,
  messages,
  pending,
  onCancel,
  onDelete,
  onSubmitName,
}: Omit<LibraryDialogsProps, "dialog"> & { dialog: LibraryDialogState }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [value, setValue] = useState(() => libraryDialogInitialValue(dialog));
  const dialogRef = useModalDialog<HTMLFormElement>({
    initialFocusRef: inputRef,
    onClose: () => {
      if (!pending) onCancel();
    },
  });

  useEffect(() => {
    window.setTimeout(() => inputRef.current?.select(), 0);
  }, [dialog]);

  const isDeleteDialog = dialog.kind === "delete-clip";
  const title = libraryDialogTitle(dialog, messages);
  const body = libraryDialogBody(dialog, messages);
  const inputLabel =
    dialog.kind === "rename-clip"
      ? messages.library.clipTitlePrompt
      : messages.library.folderNamePrompt;
  const canSubmit = isDeleteDialog || value.trim().length > 0;

  const submitDialog = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (pending || !canSubmit) {
      return;
    }

    if (dialog.kind === "delete-clip") {
      onDelete(dialog.clip);
      return;
    }

    onSubmitName(dialog, value.trim());
  };

  return (
    <div
      className="delete-dialog-backdrop"
      role="presentation"
      onClick={pending ? undefined : onCancel}
    >
      <form
        aria-labelledby="library-dialog-title"
        aria-modal="true"
        className="delete-dialog library-dialog"
        ref={dialogRef}
        role={isDeleteDialog ? "alertdialog" : "dialog"}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onSubmit={submitDialog}
      >
        <h2 id="library-dialog-title">{title}</h2>
        <p>{body}</p>
        {isDeleteDialog ? (
          <div className="library-dialog-warning">
            <AlertTriangle size={17} />
            <strong>{dialog.clip.title}</strong>
          </div>
        ) : (
          <label className="library-dialog-field">
            <span>{inputLabel}</span>
            <input
              ref={inputRef}
              disabled={pending}
              value={value}
              onChange={(event) => setValue(event.currentTarget.value)}
            />
          </label>
        )}
        <div className="delete-dialog-actions">
          <button disabled={pending} type="button" onClick={onCancel}>
            {messages.library.cancel}
          </button>
          <button
            className={isDeleteDialog ? "danger" : ""}
            disabled={pending || !canSubmit}
            type="submit"
          >
            {isDeleteDialog
              ? messages.library.deleteClip
              : messages.library.save}
          </button>
        </div>
      </form>
    </div>
  );
}

function libraryDialogTitle(
  dialog: LibraryDialogState,
  messages: Messages,
): string {
  if (dialog.kind === "create-folder") {
    return messages.library.createFolder;
  }

  if (dialog.kind === "rename-folder") {
    return messages.library.renameFolder;
  }

  if (dialog.kind === "rename-clip") {
    return messages.library.renameClip;
  }

  return messages.library.deleteClip;
}

function libraryDialogBody(
  dialog: LibraryDialogState,
  messages: Messages,
): string {
  if (dialog.kind === "delete-clip") {
    return messages.library.deleteClipConfirm;
  }

  if (dialog.kind === "create-folder") {
    return messages.library.createFolderDialogBody;
  }

  return dialog.kind === "rename-folder"
    ? messages.library.renameFolderDialogBody
    : messages.library.renameClipDialogBody;
}

function libraryDialogInitialValue(dialog: LibraryDialogState): string {
  if (dialog.kind === "delete-clip") {
    return "";
  }

  return dialog.initialValue;
}

function libraryDialogKey(dialog: LibraryDialogState): string {
  if (dialog.kind === "rename-folder") {
    return `${dialog.kind}:${dialog.folder.id}`;
  }

  if (dialog.kind === "rename-clip" || dialog.kind === "delete-clip") {
    return `${dialog.kind}:${dialog.clip.id}`;
  }

  return dialog.kind;
}
