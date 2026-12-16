import { useLayoutEffect, useMemo, useRef } from "react";
import type { VisualSyncState } from "../lib/scheduler";
import {
  computeStableSchedulerCountdown,
  type StableSchedulerCountdown,
} from "../lib/schedulerCountdown";

type CountdownVisualState = Pick<
  VisualSyncState,
  | "frame"
  | "lastSwitchBeat"
  | "nextSwitchBeat"
  | "settings"
  | "status"
  | "switchCount"
>;

export function useStableSchedulerCountdown(
  visual: CountdownVisualState | null,
  windowScope: string | null = null,
): StableSchedulerCountdown | null {
  const previousRef = useRef<StableSchedulerCountdown | null>(null);
  const countdown = useMemo(
    () =>
      visual
        ? computeStableSchedulerCountdown(
            visual,
            // Countdown smoothing needs committed history without scheduling a
            // second render for every 90 ms player frame.
            // eslint-disable-next-line react-hooks/refs
            previousRef.current,
            windowScope,
          )
        : null,
    [visual, windowScope],
  );
  const preservePrevious = Boolean(
    visual && visual.settings.enabled && visual.status !== "idle",
  );

  useLayoutEffect(() => {
    previousRef.current =
      countdown ?? (preservePrevious ? previousRef.current : null);
  }, [countdown, preservePrevious]);

  return countdown;
}
