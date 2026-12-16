import { useState } from "react";
import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import type { OperationFeedback } from "./operationFeedbackLogic";
import { RemoteTrackLinkEditorDialog } from "./RemoteTrackLinkEditorDialog";
import { TrackLinkEditorDialog } from "./TrackLinkEditorDialog";

export function useLibraryTrackLinkEditor(
  messages: Messages,
  refreshLibrary: () => void,
  onFeedback: (feedback: Omit<OperationFeedback, "id">) => void,
) {
  const [clip, setClip] = useState<MediaClip | null>(null);
  return {
    editor: (
      <TrackLinkEditorDialog
        clip={clip}
        messages={messages}
        onClose={() => setClip(null)}
        onSaved={() => {
          refreshLibrary();
          onFeedback({
            tone: "success",
            title: messages.operations.trackLinksSaved,
            detail: messages.operations.trackLinksSaved,
          });
        }}
      />
    ),
    open: setClip,
  };
}

export function useRemoteTrackLinkEditor(
  messages: Messages,
  token: string,
  refreshLibrary: () => void | Promise<unknown>,
) {
  const [clip, setClip] = useState<MediaClip | null>(null);
  return {
    editor: (
      <RemoteTrackLinkEditorDialog
        clip={clip}
        messages={messages}
        token={token}
        onClose={() => setClip(null)}
        onSaved={() => void refreshLibrary()}
      />
    ),
    open: setClip,
  };
}
