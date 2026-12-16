import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import { formatText, type OperationFeedback } from "./operationFeedbackLogic";

export function libraryMoveFeedback(
  clip: MediaClip,
  folderId: string,
  customFolders: LibraryFolder[],
  messages: Messages,
): Omit<OperationFeedback, "id"> {
  const folderName =
    customFolders.find((folder) => folder.id === folderId)?.name ??
    messages.library.unassignedFolder;

  return {
    tone: "success",
    title: messages.library.clipMovedToastTitle,
    detail: formatText(messages.library.clipMovedToastDetail, {
      title: clip.title,
      folder: folderName,
    }),
  };
}
