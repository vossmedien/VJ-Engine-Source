import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialBeatClockState } from "../lib/beatClock";
import type { UseBeatClockResult } from "./useBeatClock";
import { useThrottledBeatClockView } from "./useThrottledBeatClockView";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let performanceNow = 0;

describe("useThrottledBeatClockView", () => {
  beforeEach(() => {
    reactActEnvironment().IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    performanceNow = 0;
    vi.spyOn(performance, "now").mockImplementation(() => performanceNow);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
    root = null;
    container = null;
  });

  it("coalesces fast signal frames but publishes operational changes immediately", () => {
    const base = beatClock();
    const render = (value: UseBeatClockResult) =>
      act(() => root?.render(<Harness beatClock={value} />));

    render(base);
    expect(container?.textContent).toBe("0:idle");

    render({
      ...base,
      state: { ...base.state, beatIndex: 1, energy: 0.2 },
    });
    render({
      ...base,
      state: { ...base.state, beatIndex: 2, energy: 0.4 },
    });
    expect(container?.textContent).toBe("0:idle");

    act(() => {
      performanceNow = 1_000;
      vi.advanceTimersByTime(1_000);
    });
    expect(container?.textContent).toBe("2:idle");

    render({
      ...base,
      state: { ...base.state, beatIndex: 3, mode: "system", status: "running" },
    });
    expect(container?.textContent).toBe("3:running");
  });
});

function Harness({ beatClock }: { beatClock: UseBeatClockResult }) {
  const view = useThrottledBeatClockView(beatClock);
  return <span>{`${view.state.beatIndex}:${view.state.status}`}</span>;
}

function beatClock(): UseBeatClockResult {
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
    state: createInitialBeatClockState(),
    stop: noop,
    tap: noop,
    toggleLock: noop,
  };
}

function reactActEnvironment(): typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
} {
  return globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  };
}
