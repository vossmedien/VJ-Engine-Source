import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQueuedBeatAnalysisFrame } from "./useQueuedBeatAnalysisFrame";
import type { FrequencyBands } from "../lib/beatClock";

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

describe("useQueuedBeatAnalysisFrame", () => {
  beforeEach(() => {
    reactActEnvironment().IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
  });

  afterEach(() => {
    if (mountedRoot && mountedContainer) {
      act(() => mountedRoot?.unmount());
      mountedContainer.remove();
    }

    mountedRoot = null;
    mountedContainer = null;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("delivers the strongest queued beat frame instead of dropping it", () => {
    const delivered: Array<{ atMs: number; energy: number }> = [];
    let queue: QueueApi | null = null;

    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    act(() => {
      mountedRoot?.render(
        <QueueHarness
          onFrame={(atMs, energy) => delivered.push({ atMs, energy })}
          onReady={(value) => {
            queue = value;
          }}
        />,
      );
    });

    act(() => {
      requireQueue(queue).push(0, 0.2, bands(0.2));
    });

    expect(delivered).toEqual([{ atMs: 0, energy: 0.2 }]);

    act(() => {
      requireQueue(queue).push(60, 0.12, bands(0.12));
      requireQueue(queue).push(90, 0.95, bands(0.95));
      requireQueue(queue).push(120, 0.08, bands(0.08));
      vi.advanceTimersByTime(280);
    });

    expect(delivered).toEqual([
      { atMs: 0, energy: 0.2 },
      { atMs: 90, energy: 0.95 },
    ]);
  });
});

type QueueApi = ReturnType<typeof useQueuedBeatAnalysisFrame>;

function QueueHarness({
  onFrame,
  onReady,
}: {
  onFrame: (atMs: number, energy: number, bands: FrequencyBands) => void;
  onReady: (value: QueueApi) => void;
}) {
  const queue = useQueuedBeatAnalysisFrame(onFrame);

  onReady(queue);

  return null;
}

function bands(value: number): FrequencyBands {
  return {
    high: value,
    low: value,
    mid: value,
  };
}

function requireQueue(value: QueueApi | null): QueueApi {
  if (!value) {
    throw new Error("Queue hook did not render.");
  }

  return value;
}

function reactActEnvironment(): { IS_REACT_ACT_ENVIRONMENT?: boolean } {
  return globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
}
