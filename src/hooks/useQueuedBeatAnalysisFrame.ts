import { useCallback, useRef } from "react";
import type { FrequencyBands } from "../lib/beatClock";

type PendingAnalysisFrame = {
  atMs: number;
  bands: FrequencyBands;
  energy: number;
};

const minFrameIntervalMs = 250;

export function useQueuedBeatAnalysisFrame(
  onFrame: (atMs: number, energy: number, bands: FrequencyBands) => void,
) {
  const pendingFrameRef = useRef<PendingAnalysisFrame | null>(null);
  const timeoutIdRef = useRef<number | null>(null);
  const lastDeliveredAtRef = useRef<number | null>(null);

  const cancel = useCallback(() => {
    if (timeoutIdRef.current !== null) {
      window.clearTimeout(timeoutIdRef.current);
    }

    timeoutIdRef.current = null;
    pendingFrameRef.current = null;
  }, []);

  const deliver = useCallback(() => {
    const frame = pendingFrameRef.current;

    timeoutIdRef.current = null;
    pendingFrameRef.current = null;

    if (frame) {
      lastDeliveredAtRef.current = performance.now();
      onFrame(frame.atMs, frame.energy, frame.bands);
    }
  }, [onFrame]);

  const schedule = useCallback(() => {
    if (timeoutIdRef.current !== null) {
      return;
    }

    const elapsedMs =
      lastDeliveredAtRef.current === null
        ? minFrameIntervalMs
        : performance.now() - lastDeliveredAtRef.current;
    const delayMs = Math.max(0, minFrameIntervalMs - elapsedMs);

    if (delayMs <= 0) {
      deliver();
      return;
    }

    timeoutIdRef.current = window.setTimeout(deliver, delayMs);
  }, [deliver]);

  const push = useCallback(
    (atMs: number, energy: number, bands: FrequencyBands) => {
      pendingFrameRef.current = strongestFrame(pendingFrameRef.current, {
        atMs,
        bands,
        energy,
      });
      schedule();
    },
    [schedule],
  );

  return { cancel, push };
}

function strongestFrame(
  current: PendingAnalysisFrame | null,
  incoming: PendingAnalysisFrame,
): PendingAnalysisFrame {
  return current && current.energy > incoming.energy ? current : incoming;
}
