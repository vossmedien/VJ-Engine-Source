import { describe, expect, it } from "vitest";
import {
  createPlaybackTempoStabilityState,
  hasMaterialTempoChange,
  type PlaybackTempoStabilityState,
  updatePlaybackTempoStability,
} from "./playbackTempoStability";

describe("playback tempo stability", () => {
  it("holds the playback rate through small live BPM fluctuations", () => {
    expect(hasMaterialTempoChange(129, 130)).toBe(false);
    expect(hasMaterialTempoChange(129, 127.5)).toBe(false);
  });

  it("applies a tempo only after a stable calibration window", () => {
    let state = updatePlaybackTempoStability(
      createPlaybackTempoStabilityState(),
      { atMs: 100, bpm: 128, contextKey: "track-a" },
    );
    state = updatePlaybackTempoStability(state, {
      atMs: 1_100,
      bpm: 129,
      contextKey: "track-a",
    });
    expect(state.appliedBpm).toBeNull();

    state = updatePlaybackTempoStability(state, {
      atMs: 2_200,
      bpm: 128.5,
      contextKey: "track-a",
    });
    expect(state.appliedBpm).toBeCloseTo(128.26, 2);
  });

  it("keeps the applied tempo while a large new candidate stabilizes", () => {
    let state: PlaybackTempoStabilityState = {
      ...createPlaybackTempoStabilityState(),
      appliedBpm: 128,
      candidateBpm: 128,
      candidateSinceMs: 100,
      contextKey: "track-a",
    };
    state = updatePlaybackTempoStability(state, {
      atMs: 3_000,
      bpm: 81,
      contextKey: "track-a",
    });
    expect(state.appliedBpm).toBe(128);

    state = updatePlaybackTempoStability(state, {
      atMs: 5_100,
      bpm: 81.5,
      contextKey: "track-a",
    });
    expect(state.appliedBpm).toBeCloseTo(81.1, 2);
  });

  it("resets immediately for a new track and tolerates brief signal loss", () => {
    let state: PlaybackTempoStabilityState = {
      ...createPlaybackTempoStabilityState(),
      appliedBpm: 128,
      candidateBpm: 128,
      candidateSinceMs: 100,
      contextKey: "track-a",
    };
    state = updatePlaybackTempoStability(state, {
      atMs: 3_000,
      bpm: null,
      contextKey: "track-a",
    });
    expect(state.appliedBpm).toBe(128);

    state = updatePlaybackTempoStability(state, {
      atMs: 3_100,
      bpm: 124,
      contextKey: "track-b",
    });
    expect(state.appliedBpm).toBeNull();
    expect(state.candidateBpm).toBe(124);
  });
});
