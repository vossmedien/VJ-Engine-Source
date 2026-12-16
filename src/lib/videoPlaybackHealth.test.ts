import { describe, expect, it } from "vitest";
import {
  createVideoPlaybackHealthState,
  updateVideoPlaybackHealth,
} from "./videoPlaybackHealth";

describe("videoPlaybackHealth", () => {
  it("does not recover while visible playback advances", () => {
    const state = createVideoPlaybackHealthState("clip-a", 0, 1);
    const result = updateVideoPlaybackHealth(state, {
      atMs: 300,
      clipId: "clip-a",
      currentTimeSeconds: 1.2,
      paused: false,
      playing: true,
      readyState: 4,
      seeking: false,
      visible: true,
    });

    expect(result.action).toBe("none");
    expect(result.state.lastProgressAtMs).toBe(300);
    expect(result.state.lastTimeSeconds).toBe(1.2);
  });

  it("resumes a visible video that paused during playback", () => {
    const state = createVideoPlaybackHealthState("clip-a", 0, 1);
    const result = updateVideoPlaybackHealth(state, {
      atMs: 900,
      clipId: "clip-a",
      currentTimeSeconds: 1,
      paused: true,
      playing: true,
      readyState: 4,
      seeking: false,
      visible: true,
    });

    expect(result.action).toBe("resume");
    expect(result.state.recoveryCount).toBe(1);
  });

  it("resumes a loaded video whose time stops advancing", () => {
    const state = createVideoPlaybackHealthState("clip-a", 0, 1);
    const result = updateVideoPlaybackHealth(state, {
      atMs: 1300,
      clipId: "clip-a",
      currentTimeSeconds: 1,
      paused: false,
      playing: true,
      readyState: 4,
      seeking: false,
      visible: true,
    });

    expect(result.action).toBe("resume");
  });

  it("reloads after repeated hard stalls", () => {
    const state = {
      ...createVideoPlaybackHealthState("clip-a", 0, 1),
      lastRecoveryAtMs: 2600,
      recoveryCount: 2,
    };
    const result = updateVideoPlaybackHealth(state, {
      atMs: 4300,
      clipId: "clip-a",
      currentTimeSeconds: 1,
      paused: false,
      playing: true,
      readyState: 4,
      seeking: false,
      visible: true,
    });

    expect(result.action).toBe("reload");
    expect(result.state.recoveryCount).toBe(3);
  });

  it("waits while playback is hidden, stopped, loading, or seeking", () => {
    const state = createVideoPlaybackHealthState("clip-a", 0, 1);
    const base = {
      atMs: 2000,
      clipId: "clip-a",
      currentTimeSeconds: 1,
      paused: false,
      playing: true,
      readyState: 4,
      seeking: false,
      visible: true,
    };

    expect(
      updateVideoPlaybackHealth(state, { ...base, visible: false }).action,
    ).toBe("none");
    expect(
      updateVideoPlaybackHealth(state, { ...base, playing: false }).action,
    ).toBe("none");
    expect(
      updateVideoPlaybackHealth(state, { ...base, readyState: 1 }).action,
    ).toBe("none");
    expect(
      updateVideoPlaybackHealth(state, { ...base, seeking: true }).action,
    ).toBe("none");
  });
});
