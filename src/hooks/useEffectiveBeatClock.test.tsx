import { act, Profiler } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createInitialBeatClockState,
  type BeatClockState,
} from "../lib/beatClock";
import type { SchedulerTrackContext } from "../lib/player";
import { useEffectiveBeatClock } from "./useEffectiveBeatClock";

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

describe("useEffectiveBeatClock", () => {
  afterEach(() => {
    if (mountedRoot && mountedContainer) {
      act(() => mountedRoot?.unmount());
      mountedContainer.remove();
    }

    mountedRoot = null;
    mountedContainer = null;
    vi.useRealTimers();
  });

  it("uses live audio updates without an extra derived-state commit", () => {
    vi.useFakeTimers();
    const liveClock = createInitialBeatClockState({
      bpm: 120,
      mode: "live",
      status: "running",
    });
    const { commits, rerender } = renderProbe(liveClock, null);

    for (let beatIndex = 1; beatIndex <= 8; beatIndex += 1) {
      const previousCommits = commits.length;
      rerender({ ...liveClock, beatIndex }, null);
      expect(commits.length - previousCommits).toBe(1);
    }
  });

  it("keeps the track BPM fallback anchor across raw clock updates", () => {
    vi.useFakeTimers();
    const context: SchedulerTrackContext = {
      bpm: 120,
      id: "manual-track",
      title: "Manual Track",
    };
    const { container, rerender } = renderProbe(silentSystemClock(), context);

    expect(readBeatIndex(container)).toBe(0);

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    rerender(silentSystemClock({ message: "Still silent." }), context);

    expect(readBeatIndex(container)).toBeGreaterThanOrEqual(3);
  });

  it("falls back when a valid-looking system clock stops ticking", () => {
    vi.useFakeTimers();
    const context: SchedulerTrackContext = {
      bpm: 130,
      id: "manual-track",
      title: "Manual Track",
    };
    const { container } = renderProbe(
      createInitialBeatClockState({
        bands: { high: 0.06, low: 0.22, mid: 0.12 },
        beatIndex: 28,
        bpm: 130,
        confidence: 0.62,
        energy: 0.12,
        mode: "system",
        status: "running",
      }),
      context,
    );

    expect(readBeatIndex(container)).toBe(28);

    act(() => {
      vi.advanceTimersByTime(1500);
    });

    expect(readBeatIndex(container)).toBeGreaterThan(0);
    expect(readBeatIndex(container)).not.toBe(28);
  });

  it("projects a stale system clock even before track context is available", () => {
    vi.useFakeTimers();
    const { container } = renderProbe(
      createInitialBeatClockState({
        bands: { high: 0.06, low: 0.22, mid: 0.12 },
        beatIndex: 15,
        bpm: 130,
        confidence: 0.62,
        energy: 0.12,
        mode: "system",
        status: "running",
      }),
      null,
    );

    expect(readBeatIndex(container)).toBe(15);

    act(() => {
      vi.advanceTimersByTime(1500);
    });

    expect(readBeatIndex(container)).toBeGreaterThan(15);
  });
});

function EffectiveBeatClockProbe({
  state,
  trackContext,
}: {
  state: BeatClockState;
  trackContext: SchedulerTrackContext | null;
}) {
  const effective = useEffectiveBeatClock(state, trackContext);

  return (
    <output>
      {JSON.stringify({
        beatIndex: effective.beatIndex,
        message: effective.message,
      })}
    </output>
  );
}

function renderProbe(
  state: BeatClockState,
  trackContext: SchedulerTrackContext | null,
) {
  const container = document.createElement("div");
  const root = createRoot(container);
  mountedRoot = root;
  mountedContainer = container;
  document.body.append(container);
  const commits: string[] = [];

  const render = (
    nextState: BeatClockState,
    nextTrackContext: SchedulerTrackContext | null,
  ) => {
    act(() => {
      root.render(
        <Profiler id="clock" onRender={(_id, phase) => commits.push(phase)}>
          <EffectiveBeatClockProbe
            state={nextState}
            trackContext={nextTrackContext}
          />
        </Profiler>,
      );
    });
  };

  render(state, trackContext);

  return { commits, container, rerender: render };
}

function readBeatIndex(container: HTMLElement): number {
  const data = JSON.parse(container.textContent || "{}") as {
    beatIndex?: number;
  };

  return data.beatIndex ?? 0;
}

function silentSystemClock(
  patch: Partial<BeatClockState> = {},
): BeatClockState {
  return createInitialBeatClockState({
    bands: { high: 0, low: 0, mid: 0 },
    bpm: null,
    confidence: 0,
    energy: 0,
    message: "System audio capture has no signal.",
    mode: "system",
    status: "running",
    ...patch,
  });
}
