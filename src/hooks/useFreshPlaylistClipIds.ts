import { useEffect, useRef, useState } from "react";
import type { MediaClip } from "../lib/player";

export function useFreshPlaylistClipIds(
  playlist: MediaClip[],
  durationMs = 30_000,
): Set<string> {
  const observedClipIdsRef = useRef<Set<string> | null>(null);
  const timerIdsRef = useRef<number[]>([]);
  const [freshClipIds, setFreshClipIds] = useState<Set<string>>(
    () => new Set(),
  );

  useEffect(
    () => () => {
      for (const timerId of timerIdsRef.current) {
        window.clearTimeout(timerId);
      }

      timerIdsRef.current = [];
    },
    [],
  );

  useEffect(() => {
    const currentIds = new Set(playlist.map((clip) => clip.id));
    const previousIds = observedClipIdsRef.current;

    observedClipIdsRef.current = currentIds;

    if (!previousIds) {
      return;
    }

    const addedClipIds = playlist
      .filter((clip) => !previousIds.has(clip.id))
      .map((clip) => clip.id);

    if (!addedClipIds.length) {
      return;
    }

    setFreshClipIds((previous) => {
      const next = new Set(previous);

      for (const clipId of addedClipIds) {
        next.add(clipId);
      }

      return next;
    });

    const timerId = window.setTimeout(() => {
      setFreshClipIds((previous) => {
        const next = new Set(previous);

        for (const clipId of addedClipIds) {
          next.delete(clipId);
        }

        return next;
      });
    }, durationMs);

    timerIdsRef.current.push(timerId);
  }, [durationMs, playlist]);

  return freshClipIds;
}
