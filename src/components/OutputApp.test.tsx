import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoClips } from "../data/demoClips";
import { de } from "../i18n/de";
import { createInitialPlayerState, type MediaClip } from "../lib/player";
import { OutputApp } from "./OutputApp";

describe("OutputApp", () => {
  it("keeps the fullscreen renderer focused on deck playback only", () => {
    const markup = renderToStaticMarkup(
      <OutputApp
        dispatchPlayerCommand={vi.fn()}
        messages={de}
        playerState={createInitialPlayerState(demoClips)}
      />,
    );

    expect(markup).toContain("output-shell");
    expect(markup).toContain("video-stage output-stage");
    expect(markup).not.toContain("warmup-preloader");
  });

  it("keeps poster frames available while videos start loading", () => {
    const clip: MediaClip = {
      durationSeconds: 12,
      id: "poster-clip",
      posterSrc: "/media/poster-clip.jpg",
      source: "provider",
      src: "/media/poster-clip.mp4",
      title: "Poster Clip",
    };
    const markup = renderToStaticMarkup(
      <OutputApp
        dispatchPlayerCommand={vi.fn()}
        messages={de}
        playerState={createInitialPlayerState([clip])}
      />,
    );

    expect(markup).toContain('poster="/media/poster-clip.jpg"');
  });
});
