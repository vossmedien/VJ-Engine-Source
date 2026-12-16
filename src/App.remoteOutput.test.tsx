import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { shouldOwnBeatClockRoute } from "./lib/beatClockRoute";
import {
  createInitialPlayerState,
  type MediaClip,
  type PlayerState,
} from "./lib/player";

let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

describe("App remote output route", () => {
  beforeEach(() => {
    reactActEnvironment().IS_REACT_ACT_ENVIRONMENT = true;
    stubVideoPlayback();
  });

  afterEach(() => {
    if (mountedRoot && mountedContainer) {
      act(() => mountedRoot?.unmount());
      mountedContainer.remove();
    }

    mountedRoot = null;
    mountedContainer = null;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loads the live remote player state when no Electron bridge exists", async () => {
    const remoteState = createRemotePlayerState();
    const fetchMock = vi.fn(async () => ({
      json: async () => ({ playerState: remoteState }),
    }));

    vi.stubGlobal("fetch", fetchMock);
    window.history.pushState(null, "", "/?token=preview-token#/output");

    mountedContainer = document.createElement("div");
    document.body.append(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    await act(async () => {
      mountedRoot?.render(<App />);
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitForVideoSource(remoteState.playlist[0]?.src ?? "");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/remote/status?token=preview-token",
      { cache: "no-store" },
    );
    expect(videoSources()).toContain(remoteState.playlist[0]?.src);
    expect(videoSources()).not.toContain("/samples/neon-grid-a.mp4");
  });

  it("keeps only Electron-backed remote routes as BeatClock owners", () => {
    expect(shouldOwnBeatClockRoute("/", false)).toBe(true);
    expect(shouldOwnBeatClockRoute("/output", true)).toBe(false);
    expect(shouldOwnBeatClockRoute("/upload", true)).toBe(false);
    expect(shouldOwnBeatClockRoute("/remote", false)).toBe(false);
    expect(shouldOwnBeatClockRoute("/remote", true)).toBe(true);
  });
});

function stubVideoPlayback(): void {
  Object.defineProperty(HTMLMediaElement.prototype, "play", {
    configurable: true,
    value: vi.fn(() => Promise.resolve()),
  });
  Object.defineProperty(HTMLMediaElement.prototype, "pause", {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(HTMLMediaElement.prototype, "load", {
    configurable: true,
    value: vi.fn(),
  });
}

function createRemotePlayerState(): PlayerState {
  const clip: MediaClip = {
    durationSeconds: 8,
    id: "remote-clip-a",
    source: "provider",
    src: "http://127.0.0.1:5188/api/media/assets/remote/proxy",
    title: "Remote Output Clip",
  };

  return {
    ...createInitialPlayerState([clip]),
    outputOpen: true,
  };
}

function videoSources(): string[] {
  return Array.from(document.querySelectorAll("video")).map(
    (video) => video.getAttribute("src") ?? "",
  );
}

async function waitForVideoSource(source: string): Promise<void> {
  const deadline = Date.now() + 5_000;

  while (Date.now() < deadline) {
    if (videoSources().includes(source)) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

  throw new Error(`Timed out waiting for video source: ${source}`);
}

function reactActEnvironment(): { IS_REACT_ACT_ENVIRONMENT?: boolean } {
  return globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
}
