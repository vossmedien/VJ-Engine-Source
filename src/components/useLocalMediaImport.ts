import { useCallback } from "react";
import { formatText } from "./operationFeedbackLogic";
import type { Messages } from "../i18n";
import type { WorkspaceId } from "./ControlApp";

type Feedback = { tone: "success" | "error"; title: string; detail: string };

export function useLocalMediaImport(
  addFeedback: (feedback: Feedback) => void,
  messages: Messages,
  setWorkspace: (workspace: WorkspaceId) => void,
) {
  return useCallback(async () => {
    if (!window.vjEngine) {
      setWorkspace("library");
      return;
    }
    const result = await window.vjEngine.importLocalLibraryMedia();
    setWorkspace("library");
    const accepted = result.session?.files.filter(
      (file) => file.status !== "error",
    ).length ?? 0;
    const rejected = (result.session?.files.length ?? 0) - accepted;
    if (!result.canceled && accepted) {
      addFeedback({
        tone: "success",
        title: messages.launch.importStarted,
        detail: formatText(messages.launch.importStartedDetail, { count: accepted }),
      });
    }
    if (!result.canceled && rejected) {
      addFeedback({
        tone: "error",
        title: messages.launch.importRejected,
        detail: formatText(messages.launch.importRejectedDetail, { count: rejected }),
      });
    }
  }, [addFeedback, messages.launch, setWorkspace]);
}
