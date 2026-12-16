import { describe, expect, it } from "vitest";
import { readyAwareLayerOpacities } from "./videoTransition";

describe("ready-aware video transitions", () => {
  it("keeps the outgoing layer visible until the incoming clip has a frame", () => {
    expect(
      readyAwareLayerOpacities({
        crossfade: 1,
        clipIds: { A: "outgoing", B: "incoming" },
        readyClipIds: { A: "outgoing", B: null },
      }),
    ).toEqual({ A: 1, B: 0 });
  });

  it("does not fade into an unloaded layer during the first half of a transition", () => {
    expect(
      readyAwareLayerOpacities({
        crossfade: 0.3,
        clipIds: { A: "outgoing", B: "incoming" },
        readyClipIds: { A: "outgoing", B: null },
      }),
    ).toEqual({ A: 1, B: 0 });
  });

  it("starts the requested crossfade as soon as the incoming clip is ready", () => {
    expect(
      readyAwareLayerOpacities({
        crossfade: 0.72,
        clipIds: { A: "outgoing", B: "incoming" },
        readyClipIds: { A: "outgoing", B: "incoming" },
      }),
    ).toEqual({ A: 0.28, B: 0.72 });
  });
});
