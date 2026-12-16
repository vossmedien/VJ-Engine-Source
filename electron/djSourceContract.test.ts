import { afterAll, describe, expect, it } from "vitest";
import { createFilePlanSources } from "./djFilePlanSource";
import { createDjLiveSources } from "./djLiveSources";
import { createGenericDjSources } from "./genericDjSources";
import { SpotifyDesktopSource } from "./spotifyDesktopSource";
import type {
  PlaybackTrackSource,
  PlaybackTrackSourceStatus,
  TrackTimelineItem,
} from "./trackSourceContracts";

const sources: PlaybackTrackSource[] = [
  ...createDjLiveSources(),
  ...createFilePlanSources(),
  ...createGenericDjSources(),
  new SpotifyDesktopSource({ platform: "linux" }),
];

afterAll(async () => {
  await Promise.all(
    sources.map(async (source) => {
      await source.setActive?.(false);
      await source.dispose?.();
    }),
  );
});

describe("playback track source contract", () => {
  it("uses unique source IDs for every bundled adapter", () => {
    const ids = sources.map((source) => source.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining([
        "traktor",
        "virtualdj",
        "serato",
        "rekordbox",
        "engine-dj",
        "djay",
        "mixxx",
        "ableton-live",
        "alphatheta-link",
        "stagelinq",
        "generic-osc",
        "generic-websocket",
        "generic-file",
        "spotify-desktop",
      ]),
    );
  });

  it("returns one consistent, bounded status shape while inactive", async () => {
    const snapshots = await Promise.all(
      sources.map((source) => source.status()),
    );
    snapshots.forEach((snapshot, index) => {
      expect(snapshot.id).toBe(sources[index]?.id);
      assertStatusContract(snapshot);
    });
  }, 30_000);
});

function assertStatusContract(status: PlaybackTrackSourceStatus): void {
  expect(status.name.trim()).not.toBe("");
  expect(["desktop-player", "dj-software", "network-player"]).toContain(
    status.kind,
  );
  expect(typeof status.available).toBe("boolean");
  expect(typeof status.connected).toBe("boolean");
  expect(typeof status.running).toBe("boolean");
  expect(Array.isArray(status.upcomingTracks)).toBe(true);
  expect(status.upcomingTracks.length).toBeLessThanOrEqual(250);
  expect(status.loadedTracks?.length ?? 0).toBeLessThanOrEqual(8);
  if (status.currentTrack) {
    expect(status.capabilities.currentTrack).toBe(true);
    assertTrack(status.currentTrack);
  }
  if (status.loadedTracks?.length) {
    expect(status.capabilities.loadedDecks).toBe(true);
  }
  if (status.upcomingTracks.length) {
    expect(status.capabilities.upcomingTracks).toBe(true);
  }
  status.loadedTracks?.forEach(assertTrack);
  status.upcomingTracks.forEach(assertTrack);
}

function assertTrack(track: TrackTimelineItem): void {
  expect(track.id.trim()).not.toBe("");
  expect(track.providerId.trim()).not.toBe("");
  expect(track.title.trim()).not.toBe("");
  expect(Array.isArray(track.artists)).toBe(true);
  if (track.canonicalKey) {
    expect(track.canonicalKey).toMatch(/^(file|isrc|meta:v1|provider):/u);
  }
}
