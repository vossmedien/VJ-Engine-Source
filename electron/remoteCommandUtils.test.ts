import { describe, expect, it } from "vitest";
import {
  normalizeRemoteTrackContext,
  playlistClipIdsForAsset,
  queueNextTarget,
} from "./remoteCommandUtils";

describe("remote command helpers", () => {
  it("moves a library clip behind the active clip", () => {
    const result = queueNextTarget(
      {
        activeLayer: "A",
        layers: {
          A: { clipId: "clip-a" },
          B: { clipId: "clip-b" },
        },
        playlist: [
          { id: "clip-a" },
          { id: "clip-b" },
          { id: "clip-c" },
          { id: "clip-d" },
        ],
      },
      "clip-c",
    );

    expect(result).toEqual({ beforeClipId: "clip-b" });
  });

  it("places the target at the end when the active clip is unavailable", () => {
    const result = queueNextTarget(
      {
        playlist: [{ id: "clip-a" }, { id: "clip-b" }],
        selectedClipId: "missing",
      },
      "clip-b",
    );

    expect(result).toEqual({ beforeClipId: null });
  });

  it("rejects unknown or diagnostic clips", () => {
    expect(
      queueNextTarget(
        {
          playlist: [{ id: "clip-a" }, { id: "diag", source: "diagnostic" }],
        },
        "diag",
      ),
    ).toBeNull();
    expect(
      queueNextTarget({ playlist: [{ id: "clip-a" }] }, "missing"),
    ).toBeNull();
  });

  it("finds playlist segments that belong to a deleted asset", () => {
    expect(
      playlistClipIdsForAsset(
        {
          playlist: [
            { assetId: "asset-a", id: "asset-a_seg_0000" },
            { assetId: "asset-a", id: "asset-a_seg_0001" },
            { assetId: "asset-b", id: "asset-b_seg_0000" },
            { id: "asset-a", source: "provider" },
            { assetId: "asset-a", id: "diag", source: "diagnostic" },
          ],
        },
        "asset-a",
      ),
    ).toEqual(["asset-a_seg_0000", "asset-a_seg_0001", "asset-a"]);
  });

  it("keeps safe track provider metadata on remote scheduler contexts", () => {
    expect(
      normalizeRemoteTrackContext({
        contextSource: "lyrics-summary",
        durationMs: 420000,
        id: "context-manual-one",
        isPlaying: false,
        position: 0,
        progressMs: 0,
        providerId: "manual-setlist",
        source: "setlist",
        title: "Manual Track",
        trackId: "manual-one",
      }),
    ).toMatchObject({
      contextSource: "lyrics-summary",
      durationMs: 420000,
      id: "context-manual-one",
      isPlaying: false,
      position: 0,
      progressMs: 0,
      providerId: "manual-setlist",
      source: "setlist",
      title: "Manual Track",
      trackId: "manual-one",
    });
  });
});
