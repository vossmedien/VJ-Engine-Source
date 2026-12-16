import { describe, expect, it } from "vitest";
import { createInitialPlayerState, type MediaClip } from "./playerState";
import { queueClipNext } from "./libraryQueue";

describe("queueClipNext", () => {
  it("queues a new clip behind the active clip without interrupting playback", () => {
    const state = createInitialPlayerState([clip("clip-a"), clip("clip-b")]);
    const queued = queueClipNext(state, clip("clip-c"));

    expect(queued.playlist.map((item) => item.id)).toEqual([
      "clip-a",
      "clip-c",
      "clip-b",
    ]);
    expect(queued.selectedClipId).toBe("clip-a");
    expect(queued.layers[queued.activeLayer].clipId).toBe("clip-a");
  });

  it("moves an existing queued clip behind the active clip", () => {
    const state = createInitialPlayerState([
      clip("clip-a"),
      clip("clip-b"),
      clip("clip-c"),
    ]);
    const queued = queueClipNext(state, clip("clip-c"));

    expect(queued.playlist.map((item) => item.id)).toEqual([
      "clip-a",
      "clip-c",
      "clip-b",
    ]);
  });

  it("moves an already queued segment when queuing the parent asset", () => {
    const state = createInitialPlayerState([
      clip("clip-a"),
      clip("clip-b"),
      clip("asset-long:seg:0001", {
        assetId: "asset-long",
        title: "Long Crowd Clip · 0:08-0:16",
      }),
    ]);
    const queued = queueClipNext(
      state,
      clip("asset-long", {
        assetId: "asset-long",
        title: "Long Crowd Clip",
      }),
    );

    expect(queued.playlist.map((item) => item.id)).toEqual([
      "clip-a",
      "asset-long:seg:0001",
      "clip-b",
    ]);
  });
});

function clip(id: string, overrides: Partial<MediaClip> = {}): MediaClip {
  return {
    durationSeconds: 120,
    id,
    source: "provider",
    src: `/media/${id}.mp4`,
    title: id,
    ...overrides,
  };
}
