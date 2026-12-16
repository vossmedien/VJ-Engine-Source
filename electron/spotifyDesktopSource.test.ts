import { describe, expect, it, vi } from "vitest";
import { SpotifyDesktopSource } from "./spotifyDesktopSource";

describe("SpotifyDesktopSource", () => {
  it("reads the current Spotify Desktop track without Curator", async () => {
    const source = new SpotifyDesktopSource({
      runScript: async () =>
        JSON.stringify({
          album: "Don't Forget to Dance 5",
          artist: "Raumakustik",
          duration: 329_930,
          name: "Panther - Format:B Remix",
          position: 271.6,
          running: true,
          state: "playing",
        }),
    });

    await expect(source.status()).resolves.toMatchObject({
      connected: true,
      currentTrack: {
        album: "Don't Forget to Dance 5",
        artists: ["Raumakustik"],
        durationMs: 329_930,
        isPlaying: true,
        progressMs: 271_600,
        providerId: "spotify",
        source: "current",
        sourceText: "Spotify Desktop",
        title: "Panther - Format:B Remix",
      },
      id: "spotify-desktop",
      running: true,
    });
  });

  it("coalesces concurrent reads and caches the result briefly", async () => {
    const runScript = vi.fn(async () =>
      JSON.stringify({ running: false, state: "stopped" }),
    );
    const source = new SpotifyDesktopSource({
      cacheMs: 2_000,
      now: () => 1_000,
      runScript,
    });

    await Promise.all([source.status(), source.status()]);
    await source.status();

    expect(runScript).toHaveBeenCalledTimes(1);
  });

  it("reports an unavailable source off macOS", async () => {
    const source = new SpotifyDesktopSource({ platform: "linux" });

    await expect(source.status()).resolves.toMatchObject({
      available: false,
      connected: false,
      currentTrack: null,
    });
  });
});
