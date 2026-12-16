import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import { QueueResetDialog } from "./QueueResetDialog";
import {
  RemoteFeedbackToast,
  RemoteQueueDeleteDialog,
} from "./RemoteShellParts";
import type { RemoteFeedbackItem } from "./remoteFeedback";
import type { RemoteClipDeleteSource } from "./RemoteQueuePanel";

export type RemoteDeleteRequest = {
  clip: MediaClip;
  source: RemoteClipDeleteSource;
};

type RemoteAppDialogsProps = {
  deleteRequest: RemoteDeleteRequest | null;
  deleting: boolean;
  feedback: RemoteFeedbackItem | null;
  messages: Messages;
  onCancelDelete: () => void;
  onCancelReset: () => void;
  onConfirmReset: () => void;
  onDeleteLibrary: () => void;
  onRemovePlaylist: () => void;
  resetDialogOpen: boolean;
};

export function RemoteAppDialogs({
  deleteRequest,
  deleting,
  feedback,
  messages,
  onCancelDelete,
  onCancelReset,
  onConfirmReset,
  onDeleteLibrary,
  onRemovePlaylist,
  resetDialogOpen,
}: RemoteAppDialogsProps) {
  return (
    <>
      {deleteRequest ? (
        <RemoteQueueDeleteDialog
          clip={deleteRequest.clip}
          deleting={deleting}
          messages={messages}
          source={deleteRequest.source}
          onCancel={onCancelDelete}
          onDeleteLibrary={onDeleteLibrary}
          onRemovePlaylist={onRemovePlaylist}
        />
      ) : null}
      {resetDialogOpen ? (
        <QueueResetDialog
          messages={messages}
          onCancel={onCancelReset}
          onConfirm={onConfirmReset}
        />
      ) : null}
      {feedback ? <RemoteFeedbackToast feedback={feedback} /> : null}
    </>
  );
}
