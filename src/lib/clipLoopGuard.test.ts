import { describe, expect, it } from "vitest";
import {
  createClipLoopGuardState,
  updateClipLoopGuard,
  type ClipLoopGuardState,
} from "./clipLoopGuard";

describe("clip loop guard", () => {
  it("advances shortly before the configured maximum loop count is exceeded", () => {
    let state = createClipLoopGuardState("clip-a");

    state = sample(state, 0).state;
    state = sample(state, 9.7).state;
    state = sample(state, 0.1).state;
    state = sample(state, 9.7).state;
    state = sample(state, 0.1).state;

    const result = sample(state, 9.7);

    expect(result.shouldAdvance).toBe(true);
    expect(result.state.triggered).toBe(true);
  });

  it("advances after a missed end frame once the clip loops back", () => {
    let state = createClipLoopGuardState("clip-a");

    state = sample(state, 8.8, { maxLoops: 1 }).state;
    const result = sample(state, 0.1, { maxLoops: 1 });

    expect(result.shouldAdvance).toBe(true);
    expect(result.state.loopCount).toBe(1);
  });

  it("does not advance while autoplay is disabled", () => {
    let state = createClipLoopGuardState("clip-a");

    state = sample(state, 9.9, { enabled: false, maxLoops: 1 }).state;
    const result = sample(state, 0.1, {
      enabled: false,
      maxLoops: 1,
    });

    expect(result.shouldAdvance).toBe(false);
    expect(result.state.triggered).toBe(false);
  });

  it("resets loop counters when the clip changes", () => {
    let state = createClipLoopGuardState("clip-a");

    state = sample(state, 9.9, { maxLoops: 1 }).state;
    const result = sample(state, 9.9, {
      clipId: "clip-b",
      maxLoops: 2,
    });

    expect(result.shouldAdvance).toBe(false);
    expect(result.state.clipId).toBe("clip-b");
    expect(result.state.loopCount).toBe(0);
  });
});

function sample(
  state: ClipLoopGuardState,
  currentTimeSeconds: number,
  options: {
    clipId?: string;
    durationSeconds?: number;
    enabled?: boolean;
    maxLoops?: number;
  } = {},
) {
  return updateClipLoopGuard(state, {
    clipId: options.clipId ?? state.clipId,
    currentTimeSeconds,
    durationSeconds: options.durationSeconds ?? 10,
    enabled: options.enabled ?? true,
    maxLoops: options.maxLoops ?? 3,
  });
}
