import { describe, expect, it, vi } from "vitest";
import { createInitialBeatClockState } from "../lib/beatClock";
import type { UseBeatClockResult } from "./useBeatClock";
import { createBeatClockRealtimeStore } from "./useBeatClockRealtimeStore";

describe("beat clock realtime store", () => {
  it("notifies its focused subscribers without changing the control-shell prop", () => {
    const initial = beatClock(0);
    const store = createBeatClockRealtimeStore(initial);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    store.set(initial);
    expect(listener).not.toHaveBeenCalled();

    const next = beatClock(0.8);
    store.set(next);
    expect(listener).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toBe(next);

    unsubscribe();
    store.set(beatClock(0.2));
    expect(listener).toHaveBeenCalledOnce();
  });
});

function beatClock(energy: number): UseBeatClockResult {
  const noop = () => undefined;
  return {
    devices: [],
    refreshDevices: async () => undefined,
    retrySystemAudio: async () => undefined,
    selectedDeviceId: "",
    setOffset: noop,
    setSelectedDeviceId: noop,
    startLive: async () => undefined,
    startSimulator: noop,
    startSystemAudio: async () => undefined,
    state: { ...createInitialBeatClockState(), energy },
    stop: noop,
    tap: noop,
    toggleLock: noop,
  };
}
