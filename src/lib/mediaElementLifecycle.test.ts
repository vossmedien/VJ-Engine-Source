import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  replaceMediaElement,
  unloadMediaElement,
  unloadMediaElements,
} from "./mediaElementLifecycle";

describe("media element lifecycle", () => {
  const pause = vi.fn();
  const load = vi.fn();

  beforeEach(() => {
    pause.mockClear();
    load.mockClear();

    Object.defineProperty(HTMLMediaElement.prototype, "pause", {
      configurable: true,
      value: pause,
    });
    Object.defineProperty(HTMLMediaElement.prototype, "load", {
      configurable: true,
      value: load,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("detaches media sources so browser decoders can release buffers", () => {
    const video = document.createElement("video");
    const source = document.createElement("source");

    video.setAttribute("src", "/cache/clip-a.mp4");
    source.setAttribute("src", "/cache/clip-a-alt.mp4");
    video.append(source);

    unloadMediaElement(video);

    expect(pause).toHaveBeenCalledOnce();
    expect(video.getAttribute("src")).toBeNull();
    expect(video.childElementCount).toBe(0);
    expect(load).toHaveBeenCalledOnce();
  });

  it("ignores missing elements while unloading a slot list", () => {
    const video = document.createElement("video");

    video.setAttribute("src", "/cache/clip-b.mp4");

    unloadMediaElements([null, video]);

    expect(video.getAttribute("src")).toBeNull();
    expect(load).toHaveBeenCalledOnce();
  });

  it("unloads the previous source before a callback ref drops it", () => {
    const previousVideo = document.createElement("video");
    const nextVideo = document.createElement("video");
    const elements: Array<HTMLMediaElement | null> = [previousVideo];

    previousVideo.setAttribute("src", "/cache/clip-c.mp4");
    replaceMediaElement(elements, 0, null);

    expect(previousVideo.getAttribute("src")).toBeNull();
    expect(elements[0]).toBeNull();
    expect(pause).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledOnce();

    replaceMediaElement(elements, 0, nextVideo);
    replaceMediaElement(elements, 0, nextVideo);

    expect(elements[0]).toBe(nextVideo);
    expect(pause).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledOnce();
  });
});
