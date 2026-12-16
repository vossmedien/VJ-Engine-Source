import { describe, expect, it } from "vitest";
import { findPlaybackClipForAsset } from "./libraryPlayback";
import type { MediaClip } from "./playerState";

describe("findPlaybackClipForAsset", () => {
  it("merges fresh track metadata into an existing playlist clip", () => {
    const playlistClip = clip("playlist-segment", {
      assetId: "asset-track",
      contextText: "old context",
      segmentId: "segment-a",
      trackIds: ["spotify:track:old"],
    });
    const libraryClip = clip("asset-track", {
      assetId: "asset-track",
      bpm: 128,
      contextText: "new track context",
      trackIds: ["spotify:track:new"],
    });

    const result = findPlaybackClipForAsset({
      assetId: "asset-track",
      fallbackClip: null,
      libraryClips: [libraryClip],
      playlist: [playlistClip],
    });

    expect(result).toMatchObject({
      assetId: "asset-track",
      bpm: 128,
      id: "playlist-segment",
      segmentId: "segment-a",
      trackIds: ["spotify:track:old", "spotify:track:new"],
    });
    expect(result?.contextText).toBe("old context new track context");
  });

  it("falls back to the library clip when the asset is not in the playlist", () => {
    const libraryClip = clip("asset-track", {
      assetId: "asset-track",
      trackIds: ["spotify:track:new"],
    });

    const result = findPlaybackClipForAsset({
      assetId: "asset-track",
      libraryClips: [libraryClip],
      playlist: [],
    });

    expect(result).toBe(libraryClip);
  });
});

function clip(id: string, patch: Partial<MediaClip> = {}): MediaClip {
  return {
    durationSeconds: 8,
    id,
    source: "provider",
    src: `/${id}.mp4`,
    title: id,
    ...patch,
  };
}
