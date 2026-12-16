import { useSyncExternalStore } from "react";
import type { PlayerState } from "./player";

export type PlayerRealtimeStore = {
  getSnapshot: () => PlayerState;
  set: (state: PlayerState) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createPlayerRealtimeStore(
  initialState: PlayerState,
): PlayerRealtimeStore {
  let state = initialState;
  const listeners = new Set<() => void>();

  return {
    getSnapshot: () => state,
    set: (nextState) => {
      if (Object.is(state, nextState)) return;
      state = nextState;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function usePlayerRealtimeStore(
  store: PlayerRealtimeStore,
): PlayerState {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
