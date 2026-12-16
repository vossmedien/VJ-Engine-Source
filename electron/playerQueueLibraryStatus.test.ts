import { describe, expect, it } from "vitest";
import { createInitialPlayerState, reducePlayerState } from "./playerState";

describe("player queue library status", () => {
  it("removes queued clips without changing library ready counts", () => {
    const initial = createInitialPlayerState(
      Array.from({ length: 4 }, (_, index) => ({
        assetId: `asset-${index}`,
        durationSeconds: 6,
        id: `clip-${index}`,
        source: "provider" as const,
        src: `/clip-${index}.mp4`,
        title: `Clip ${index}`,
      })),
    );
    const single = reducePlayerState(initial, {
      type: "remove-clip",
      clipId: "clip-1",
    });
    const batch = reducePlayerState(single, {
      type: "remove-clips",
      clipIds: ["clip-2", "clip-3"],
    });

    expect(single.controls.libraryStatus.readyCount).toBe(4);
    expect(batch.controls.libraryStatus.readyCount).toBe(4);
    expect(batch.playlist.map((clip) => clip.id)).toEqual(["clip-0"]);
  });
});
