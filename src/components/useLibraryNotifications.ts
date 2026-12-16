import { useEffect, useRef } from "react";
import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";
import { detectNewLibraryClips } from "../lib/libraryClipNotifications";
import { formatText } from "./operationFeedbackLogic";
import type { useOperationFeedback } from "./useOperationFeedback";

export function useLibraryNotifications(
  libraryClips: MediaClip[],
  messages: Messages,
  addFeedback: ReturnType<typeof useOperationFeedback>["addFeedback"],
) {
  const observedLibraryClipIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    const result = detectNewLibraryClips(
      observedLibraryClipIdsRef.current,
      libraryClips,
    );
    observedLibraryClipIdsRef.current = result.nextIds;

    if (!result.newClips.length) {
      return;
    }

    addFeedback({
      tone: "success",
      title: messages.library.newClipToastTitle,
      detail:
        result.newClips.length === 1
          ? formatText(messages.library.newClipToastDetail, {
              title: result.newClips[0]?.title ?? "",
            })
          : formatText(messages.library.newClipToastDetailPlural, {
              count: result.newClips.length,
            }),
    });
  }, [addFeedback, libraryClips, messages]);
}
