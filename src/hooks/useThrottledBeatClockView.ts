import { useEffect, useRef, useState } from "react";
import type { UseBeatClockResult } from "./useBeatClock";

export const controlBeatClockRefreshMs = 1_000;

export function useThrottledBeatClockView(
  beatClock: UseBeatClockResult,
  refreshMs = controlBeatClockRefreshMs,
): UseBeatClockResult {
  const [view, setView] = useState(beatClock);
  const latestRef = useRef(beatClock);
  const lastPublishedAtRef = useRef<number | null>(null);
  const urgentSignatureRef = useRef(urgentSignature(beatClock));
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    latestRef.current = beatClock;
    const now = performance.now();
    lastPublishedAtRef.current ??= now;
    const nextUrgentSignature = urgentSignature(beatClock);

    if (nextUrgentSignature !== urgentSignatureRef.current) {
      urgentSignatureRef.current = nextUrgentSignature;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      lastPublishedAtRef.current = now;
      setView(beatClock);
      return;
    }

    if (timerRef.current !== null) return;
    const elapsedMs = now - lastPublishedAtRef.current;
    timerRef.current = window.setTimeout(
      () => {
        timerRef.current = null;
        lastPublishedAtRef.current = performance.now();
        setView(latestRef.current);
      },
      Math.max(0, refreshMs - elapsedMs),
    );
  }, [beatClock, refreshMs]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    [],
  );

  return view;
}

function urgentSignature(beatClock: UseBeatClockResult): string {
  const { state } = beatClock;
  return [
    state.mode,
    state.status,
    state.locked ? "locked" : "unlocked",
    state.lockBpm ?? "none",
    state.visualOffsetMs,
    beatClock.selectedDeviceId,
    beatClock.devices.map((device) => device.deviceId).join(","),
  ].join(":");
}
