import { describe, expect, it } from "vitest";
import type { MediaClip } from "./player";
import { selectWarmupClips } from "./warmupSelection";

function clip(
  id: string,
  source: MediaClip["source"] = "local-demo",
): MediaClip {
  return {
    id,
    title: id,
    src: `/cache/${id}.mp4`,
    source,
    durationSeconds: 30,
  };
}

describe("warmup selection", () => {
  it("keeps at most two upcoming decoders resident", () => {
    const playlist = [clip("a"), clip("b"), clip("c"), clip("d")];

    expect(
      selectWarmupClips(playlist, "a", [], false).map(({ id }) => id),
    ).toEqual(["b", "c"]);
  });

  it("uses one warmup slot in low-resource mode and skips active layers", () => {
    const playlist = [
      clip("a"),
      clip("b"),
      clip("c"),
      clip("diagnostic", "diagnostic"),
    ];

    expect(
      selectWarmupClips(playlist, "a", ["b", null], true).map(({ id }) => id),
    ).toEqual(["c"]);
  });
});
