import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoClips } from "../data/demoClips";
import { de } from "../i18n/de";
import { createInitialPlayerState } from "../lib/player";
import { LivePreviewVideoStage } from "./LivePreviewVideoStage";
import { VideoStage } from "./VideoStage";

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

describe("VideoStage playback lifecycle", () => {
  afterEach(() => {
    if (mountedRoot && mountedContainer) {
      act(() => mountedRoot?.unmount());
      mountedContainer.remove();
    }

    mountedRoot = null;
    mountedContainer = null;
    vi.useRealTimers();
  });

  it("pauses an invisible deck despite frequent callback rerenders", () => {
    vi.useFakeTimers();
    const pause = vi
      .spyOn(HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(
      () => undefined,
    );

    const initial = createInitialPlayerState(demoClips.slice(0, 2));
    const state = {
      ...initial,
      activeLayer: "B" as const,
      crossfade: 1,
      visual: {
        ...initial.visual,
        crossfadeMs: 100,
      },
    };
    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    const render = () => {
      mountedRoot?.render(
        <VideoStage
          messages={de}
          state={state}
          onLayerError={() => undefined}
        />,
      );
    };

    act(render);
    const hiddenDeckVideos = [
      ...mountedContainer.querySelectorAll<HTMLVideoElement>(
        ".video-layer-a video",
      ),
    ];

    expect(hiddenDeckVideos).toHaveLength(2);
    expect(hiddenDeckVideos.map((video) => video.preload)).toEqual([
      "metadata",
      "none",
    ]);
    expect(
      [
        ...mountedContainer.querySelectorAll<HTMLVideoElement>(
          ".video-layer-b video",
        ),
      ].map((video) => video.preload),
    ).toEqual(["auto", "metadata"]);

    for (let index = 0; index < 6; index += 1) {
      act(() => {
        vi.advanceTimersByTime(50);
        render();
      });
    }

    const pausedElements = new Set(pause.mock.instances);
    expect(pausedElements.has(hiddenDeckVideos[0])).toBe(true);
    expect(pausedElements.has(hiddenDeckVideos[1])).toBe(true);
  });

  it("does not seek back when scheduler frames clone the same clip", () => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(
      () => undefined,
    );
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(
      () => undefined,
    );

    const initial = createInitialPlayerState(demoClips.slice(0, 2));
    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    act(() => {
      mountedRoot?.render(<VideoStage messages={de} state={initial} />);
    });

    const activeVideo = mountedContainer.querySelector(
      ".video-layer-a video",
    ) as HTMLVideoElement;
    activeVideo.currentTime = 2.4;
    const clonedFrameState = {
      ...initial,
      playlist: initial.playlist.map((clip) => ({ ...clip })),
      visual: {
        ...initial.visual,
        frame: {
          ...initial.visual.frame,
          atMs: initial.visual.frame.atMs + 90,
        },
      },
    };

    act(() => {
      mountedRoot?.render(
        <VideoStage messages={de} state={clonedFrameState} />,
      );
    });

    expect(activeVideo.currentTime).toBe(2.4);
  });

  it("keeps output video cadence independent from effect uniforms", () => {
    const pause = vi
      .spyOn(HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(
      () => undefined,
    );

    const state = createInitialPlayerState(demoClips.slice(0, 2));
    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    act(() => {
      mountedRoot?.render(
        <VideoStage messages={de} outputMode state={state} />,
      );
    });

    const stage = mountedContainer.querySelector(
      ".output-stage",
    ) as HTMLElement;
    expect(stage.style.getPropertyValue("--vj-crossfade-ms")).toBe("1800ms");
    expect(stage.style.getPropertyValue("--vj-video-scale")).toBe("");
    expect(stage.style.getPropertyValue("--vj-brightness")).toBe("");
    expect(mountedContainer.querySelectorAll("video")).toHaveLength(2);

    const hiddenVideo = mountedContainer.querySelector(
      ".video-layer-b video",
    ) as HTMLVideoElement;
    expect(new Set(pause.mock.instances).has(hiddenVideo)).toBe(true);
  });

  it("holds the outgoing deck's last frame instead of looping it", () => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(
      () => undefined,
    );
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(
      () => undefined,
    );

    const initial = createInitialPlayerState(demoClips.slice(0, 2));
    const transitionState = {
      ...initial,
      activeLayer: "A" as const,
      crossfade: 1,
    };
    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    act(() => {
      mountedRoot?.render(<VideoStage messages={de} state={transitionState} />);
    });

    const outgoingVideo = mountedContainer.querySelector(
      ".video-layer-b video.active",
    ) as HTMLVideoElement;
    outgoingVideo.currentTime = 2.4;

    act(() => {
      outgoingVideo.dispatchEvent(new Event("ended"));
    });

    expect(outgoingVideo.currentTime).toBe(2.4);
  });

  it("unloads preview videos while the live workspace is inactive", () => {
    const pause = vi
      .spyOn(HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(
      () => undefined,
    );

    const state = createInitialPlayerState(demoClips.slice(0, 2));
    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    act(() => {
      mountedRoot?.render(
        <LivePreviewVideoStage active messages={de} state={state} />,
      );
    });
    const previewVideos = [...mountedContainer.querySelectorAll("video")];
    expect(previewVideos).toHaveLength(4);

    act(() => {
      mountedRoot?.render(
        <LivePreviewVideoStage active={false} messages={de} state={state} />,
      );
    });

    expect(mountedContainer.querySelectorAll("video")).toHaveLength(0);
    const pausedElements = new Set(pause.mock.instances);
    expect(previewVideos.every((video) => pausedElements.has(video))).toBe(
      true,
    );
  });
});
