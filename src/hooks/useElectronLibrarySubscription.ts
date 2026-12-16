import { useEffect, type Dispatch, type SetStateAction } from "react";
import type { MediaClip } from "../lib/player";
import { reconcileMediaClips } from "../lib/mediaClipReconciliation";

export function useElectronLibrarySubscription(
  setLibraryClips: Dispatch<SetStateAction<MediaClip[]>>,
): void {
  useEffect(() => {
    const unsubscribe = window.vjEngine?.onLibraryAssets((nextLibraryClips) => {
      if (hasMediaClipArrayShape(nextLibraryClips)) {
        setLibraryClips((current) =>
          reconcileMediaClips(current, nextLibraryClips),
        );
      }
    });

    return () => unsubscribe?.();
  }, [setLibraryClips]);
}

export function hasMediaClipArrayShape(value: unknown): value is MediaClip[] {
  return (
    Array.isArray(value) &&
    value.every((item) => {
      if (!item || typeof item !== "object") {
        return false;
      }

      const clip = item as Partial<MediaClip>;
      return (
        typeof clip.id === "string" &&
        typeof clip.src === "string" &&
        typeof clip.title === "string"
      );
    })
  );
}
