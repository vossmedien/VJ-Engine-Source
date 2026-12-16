import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import {
  createInitialVisualSyncState,
  type VisualSyncState,
} from "../lib/scheduler";
import { formatCountdownTime } from "../lib/schedulerCountdown";
import { useStableSchedulerCountdown } from "./useStableSchedulerCountdown";

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

describe("useStableSchedulerCountdown", () => {
  afterEach(() => {
    if (mountedRoot && mountedContainer) {
      act(() => mountedRoot?.unmount());
      mountedContainer.remove();
    }

    mountedRoot = null;
    mountedContainer = null;
  });

  it("keeps the previous running window across transient fallback frames", () => {
    const first = visualFrame({
      atMs: 1000,
      beatIndex: 120,
      bpm: 140,
      lastSwitchBeat: 64,
      nextSwitchBeat: 144,
      status: "locked",
    });
    const fallback = visualFrame({
      atMs: 1300,
      beatIndex: 121,
      bpm: 140,
      lastSwitchBeat: 64,
      nextSwitchBeat: 144,
      status: "fallback",
    });
    const inflated = visualFrame({
      atMs: 2500,
      beatIndex: 121,
      bpm: 120,
      lastSwitchBeat: 64,
      nextSwitchBeat: 384,
      status: "locked",
    });
    const { container, getRenderCount, rerender } = renderProbe(first);

    expect(container.textContent).toBe("24 Beats · 10s");
    expect(getRenderCount()).toBe(1);

    rerender(fallback);
    expect(container.textContent).toBe("none");
    expect(getRenderCount()).toBe(2);

    rerender(inflated);
    expect(container.textContent).toBe("24 Beats · 9s");
    expect(getRenderCount()).toBe(3);
  });
});

function CountdownProbe({
  onRender,
  visual,
}: {
  onRender: () => void;
  visual: VisualSyncState;
}) {
  onRender();
  const countdown = useStableSchedulerCountdown(visual);

  return (
    <output>
      {countdown
        ? `${countdown.beatsRemaining} Beats · ${formatCountdownTime(
            countdown.secondsRemaining,
          )}`
        : "none"}
    </output>
  );
}

function renderProbe(visual: VisualSyncState) {
  const container = document.createElement("div");
  const root = createRoot(container);
  let renderCount = 0;
  mountedRoot = root;
  mountedContainer = container;
  document.body.append(container);

  const render = (nextVisual: VisualSyncState) => {
    act(() => {
      root.render(
        <CountdownProbe
          onRender={() => {
            renderCount += 1;
          }}
          visual={nextVisual}
        />,
      );
    });
  };

  render(visual);

  return { container, getRenderCount: () => renderCount, rerender: render };
}

function visualFrame({
  atMs,
  beatIndex,
  bpm,
  lastSwitchBeat,
  nextSwitchBeat,
  status,
}: {
  atMs: number;
  beatIndex: number;
  bpm: number;
  lastSwitchBeat: number;
  nextSwitchBeat: number;
  status: "locked" | "fallback";
}): VisualSyncState {
  const base = createInitialVisualSyncState();

  return createInitialVisualSyncState({
    frame: {
      ...base.frame,
      atMs,
      beatIndex,
      bpm,
      mode: status,
    },
    lastSwitchBeat,
    nextSwitchBeat,
    status,
  });
}
