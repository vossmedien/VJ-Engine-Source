import { describe, expect, it } from "vitest";
import { createInitialPlayerState, type MediaClip } from "./player";
import { outputPlaybackSignature } from "./outputPlaybackState";

const clips: MediaClip[] = [
  {
    id: "clip-a",
    title: "Clip A",
    durationSeconds: 30,
    src: "media://clip-a/proxy",
    posterSrc: "media://clip-a/poster",
    source: "provider",
  },
  {
    id: "clip-b",
    title: "Clip B",
    durationSeconds: 30,
    src: "media://clip-b/proxy",
    posterSrc: "media://clip-b/poster",
    source: "provider",
  },
];

describe("outputPlaybackSignature", () => {
  it("ignores beat-only visual frame updates", () => {
    const state = createInitialPlayerState(clips);
    const frameUpdate = {
      ...state,
      visual: {
        ...state.visual,
        frame: {
          ...state.visual.frame,
          atMs: state.visual.frame.atMs + 90,
          beatIndex: state.visual.frame.beatIndex + 0.2,
          uniforms: {
            ...state.visual.frame.uniforms,
            pulse: 0.9,
          },
        },
      },
    };

    expect(outputPlaybackSignature(frameUpdate)).toBe(
      outputPlaybackSignature(state),
    );
  });

  it("changes for output-relevant transport and layer state", () => {
    const state = createInitialPlayerState(clips);

    expect(outputPlaybackSignature({ ...state, playing: false })).not.toBe(
      outputPlaybackSignature(state),
    );
    expect(
      outputPlaybackSignature({
        ...state,
        activeLayer: "B",
        crossfade: 1,
      }),
    ).not.toBe(outputPlaybackSignature(state));
    expect(
      outputPlaybackSignature({
        ...state,
        controls: { ...state.controls, blackout: true },
      }),
    ).not.toBe(outputPlaybackSignature(state));
  });
});
