import { describe, expect, it } from "vitest";
import { selectLibraryPlaybackSegments } from "./librarySegmentWindows";

describe("selectLibraryPlaybackSegments", () => {
  it("turns short analysis segments into longer playback windows", () => {
    const segments = selectLibraryPlaybackSegments({
      assetId: "asset_party",
      durationSeconds: 180,
      fallbackSegmentCount: 3,
      qualityScore: 0.8,
      score: 0.72,
      segments: [
        segment("seg_early", 12, 18, 0.8),
        segment("seg_mid", 80, 86, 0.95),
        segment("seg_late", 150, 156, 0.9),
      ],
    });

    expect(segments).toHaveLength(3);
    expect(segments.map((item) => item.id)).toEqual([
      "window_seg_mid",
      "window_seg_late",
      "window_seg_early",
    ]);
    expect(segments.map((item) => item.duration_seconds)).toEqual([45, 45, 45]);
    expect(segments.map((item) => item.start_seconds)).toEqual([80, 135, 12]);
    expect(segments.every((item) => item.end_seconds <= 180)).toBe(true);
  });

  it("keeps short AI clips at their real duration", () => {
    const segments = selectLibraryPlaybackSegments({
      assetId: "ai_clip",
      durationSeconds: 8,
      fallbackSegmentCount: 3,
      qualityScore: 0.9,
      score: 0.9,
      segments: [segment("ai_full", 0, 8, 0.9, "ai_clip")],
    });

    expect(segments).toEqual([
      {
        id: "window_ai_full",
        asset_id: "ai_clip",
        duration_seconds: 8,
        end_seconds: 8,
        score: 0.9,
        metadata_json: null,
        start_seconds: 0,
      },
    ]);
  });

  it("prefers scene motion peaks over slightly higher raw scores", () => {
    const segments = selectLibraryPlaybackSegments({
      assetId: "asset_motion",
      durationSeconds: 180,
      fallbackSegmentCount: 2,
      qualityScore: 0.8,
      score: 0.72,
      segments: [
        segment("seg_static", 12, 20, 0.93, "asset_motion"),
        segment("seg_motion", 80, 88, 0.84, "asset_motion", {
          motion: 0.58,
          scene_anchor: true,
        }),
      ],
    });

    expect(segments.map((item) => item.id)).toEqual([
      "window_seg_motion",
      "window_seg_static",
    ]);
  });

  it("falls back to spaced windows for long unsegmented assets", () => {
    const segments = selectLibraryPlaybackSegments({
      assetId: "long_upload",
      durationSeconds: 660,
      fallbackSegmentCount: 3,
      qualityScore: 0.62,
      score: 0.5,
      segments: [],
    });

    expect(segments).toHaveLength(3);
    expect(segments.map((item) => item.id)).toEqual([
      "auto_window_1",
      "auto_window_2",
      "auto_window_3",
    ]);
    expect(segments.map((item) => item.start_seconds)).toEqual([
      153.75, 307.5, 461.25,
    ]);
    expect(segments.map((item) => item.duration_seconds)).toEqual([45, 45, 45]);
  });

  it("skips near-duplicate anchors from the same asset", () => {
    const segments = selectLibraryPlaybackSegments({
      assetId: "asset_close",
      durationSeconds: 160,
      fallbackSegmentCount: 3,
      qualityScore: 0.88,
      score: 0.8,
      segments: [
        segment("seg_a", 20, 28, 0.9, "asset_close"),
        segment("seg_b", 24, 31, 0.88, "asset_close"),
        segment("seg_c", 120, 128, 0.82, "asset_close"),
      ],
    });

    expect(segments).toHaveLength(3);
    expect(segments.map((item) => item.id)).toEqual([
      "window_seg_a",
      "window_seg_c",
      "auto_window_2",
    ]);
    expect(segments.map((item) => item.start_seconds)).toEqual([20, 115, 57.5]);
  });
});

function segment(
  id: string,
  startSeconds: number,
  endSeconds: number,
  score: number,
  assetId = "asset_party",
  metadata: Record<string, unknown> | null = null,
) {
  return {
    id,
    asset_id: assetId,
    duration_seconds: endSeconds - startSeconds,
    end_seconds: endSeconds,
    metadata_json: metadata ? JSON.stringify(metadata) : null,
    score,
    start_seconds: startSeconds,
  };
}
