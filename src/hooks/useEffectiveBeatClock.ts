import { useEffect, useRef, useState } from "react";
import type { BeatClockState } from "../lib/beatClock";
import type { SchedulerTrackContext } from "../lib/player";
import {
  buildTrackBeatFallbackClock,
  createTrackBeatFallbackAnchor,
  needsTrackBeatFallback,
  trackBeatFallbackKey,
  type TrackBeatFallbackAnchor,
} from "../lib/trackBeatFallback";

const refreshMs = 250;
const staleSystemClockFallbackMs = 900;

export function useEffectiveBeatClock(
  beatClockState: BeatClockState,
  trackContext: SchedulerTrackContext | null,
): BeatClockState {
  const [fallbackState, setFallbackState] = useState<BeatClockState | null>(
    null,
  );
  const anchorRef = useRef<TrackBeatFallbackAnchor | null>(null);
  const rawProgressRef = useRef<{ changedAtMs: number; key: string } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    const update = () => {
      if (cancelled) {
        return;
      }

      const nowMs = performance.now();
      const progressKey = beatClockProgressKey(beatClockState);
      if (rawProgressRef.current?.key !== progressKey) {
        rawProgressRef.current = { changedAtMs: nowMs, key: progressKey };
      }
      const staleMs = nowMs - (rawProgressRef.current?.changedAtMs ?? nowMs);
      const systemFallbackContext = staleSystemFallbackContext(
        beatClockState,
        trackContext,
        staleMs,
      );
      const fallbackContext = trackContext ?? systemFallbackContext;
      const key = trackBeatFallbackKey(fallbackContext);
      const staleSystemClock =
        beatClockState.mode === "system" &&
        beatClockState.status === "running" &&
        Boolean(beatClockState.bpm) &&
        staleMs >= staleSystemClockFallbackMs;
      const fallbackNeeded =
        needsTrackBeatFallback(beatClockState) || staleSystemClock;

      if (!key || !fallbackNeeded) {
        anchorRef.current = null;
        // Raw audio already rendered the caller; copying it into state would
        // commit every input frame twice. Only a projected fallback needs state.
        setFallbackState(null);
        return;
      }

      if (anchorRef.current?.key !== key) {
        anchorRef.current = createTrackBeatFallbackAnchor({
          beatClock: beatClockState,
          context: fallbackContext,
          key,
          startedAtMs: nowMs,
        });
      }

      setFallbackState(
        buildTrackBeatFallbackClock({
          anchor: anchorRef.current,
          atMs: nowMs,
          beatClock: beatClockState,
          context: fallbackContext,
          force: staleSystemClock,
        }) ?? beatClockState,
      );
    };
    const timer = window.setInterval(update, refreshMs);
    update();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [beatClockState, trackContext]);

  return fallbackState ?? beatClockState;
}

function beatClockProgressKey(beatClockState: BeatClockState): string {
  return [
    beatClockState.mode,
    beatClockState.status,
    beatClockState.bpm ?? "none",
    beatClockState.beatIndex,
  ].join(":");
}

function staleSystemFallbackContext(
  beatClockState: BeatClockState,
  trackContext: SchedulerTrackContext | null,
  staleMs: number,
): SchedulerTrackContext | null {
  if (
    trackContext ||
    beatClockState.mode !== "system" ||
    beatClockState.status !== "running" ||
    !beatClockState.bpm ||
    staleMs < staleSystemClockFallbackMs
  ) {
    return null;
  }

  const beatMs = 60000 / beatClockState.bpm;

  return {
    bpm: beatClockState.bpm,
    id: `system-stale-${beatClockState.bpm}`,
    isPlaying: true,
    progressMs: Math.max(0, beatClockState.beatIndex * beatMs),
    title: "Systemaudio",
  };
}
