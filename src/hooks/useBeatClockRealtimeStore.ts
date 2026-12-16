import { useSyncExternalStore } from "react";
import type { UseBeatClockResult } from "./useBeatClock";

export type BeatClockRealtimeStore = {
  getSnapshot: () => UseBeatClockResult;
  set: (beatClock: UseBeatClockResult) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createBeatClockRealtimeStore(
  initialBeatClock: UseBeatClockResult,
): BeatClockRealtimeStore {
  let beatClock = initialBeatClock;
  const listeners = new Set<() => void>();

  return {
    getSnapshot: () => beatClock,
    set: (nextBeatClock) => {
      if (Object.is(beatClock, nextBeatClock)) return;
      beatClock = nextBeatClock;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function useBeatClockRealtimeStore(
  store: BeatClockRealtimeStore,
): UseBeatClockResult {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
