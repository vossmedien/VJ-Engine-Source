import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GenericWebSocketDjSource,
  NowPlayingFileSource,
  parseNowPlayingText,
} from "./genericDjSources";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

describe("generic DJ sources", () => {
  it("replays load, cue, confirmed fader switch, disconnect, and reconnect", async () => {
    let now = 1_000;
    const source = new GenericWebSocketDjSource({ now: () => now });
    const deckA = deck(1, "Track A", 1, true, true);
    const deckBCue = deck(2, "Track B", 0, false, true);

    source.ingest({ decks: [deckA, deckBCue], type: "snapshot" });
    expect((await source.status()).currentTrack).toMatchObject({
      source: "current",
      title: "Track A",
    });

    now += 100;
    source.ingest({ decks: [deckA, deckBCue], type: "snapshot" });
    expect((await source.status()).currentTrack?.title).toBe("Track A");

    const deckBUp = deck(2, "Track B", 0.85, false, true);
    const deckADown = deck(1, "Track A", 0.05, false, true);
    now += 100;
    source.ingest({ decks: [deckADown, deckBUp], type: "snapshot" });
    expect((await source.status()).currentTrack?.title).toBe("Track A");
    now += 100;
    source.ingest({ decks: [deckADown, deckBUp], type: "snapshot" });
    expect((await source.status()).currentTrack?.title).toBe("Track B");

    now += 16_000;
    expect(await source.status()).toMatchObject({
      connected: false,
      currentTrack: null,
    });
    source.ingest({ decks: [deckBUp], type: "snapshot" });
    expect(await source.status()).toMatchObject({ connected: true });
  });

  it("prioritizes an explicit on-air deck over a louder inferred deck", async () => {
    const source = new GenericWebSocketDjSource();
    const onAir = deck(1, "On Air", 0.4, true, true);
    const louder = deck(2, "Fader Only", 0.9, false, true);

    source.ingest({ decks: [onAir, louder], type: "snapshot" });

    expect((await source.status()).currentTrack).toMatchObject({
      deck: 1,
      isOnAir: true,
      source: "current",
      title: "On Air",
    });
  });

  it("reads JSON and plain-text now-playing files without writing to them", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-now-playing-"));
    roots.push(root);
    const filePath = path.join(root, "now-playing.txt");
    fs.writeFileSync(filePath, "DJ Test - Warehouse", "utf8");
    const source = new NowPlayingFileSource(filePath);
    source.setActive(true);

    expect(await source.status()).toMatchObject({
      currentTrack: { artists: ["DJ Test"], title: "Warehouse" },
      health: "ready",
    });
    expect(
      parseNowPlayingText('{"title":"JSON Track","artist":"JSON DJ"}'),
    ).toMatchObject({
      artists: ["JSON DJ"],
      title: "JSON Track",
    });
  });
});

function deck(
  number: number,
  title: string,
  fader: number,
  isOnAir: boolean,
  isPlaying: boolean,
) {
  return {
    deck: number,
    fader,
    isOnAir,
    track: { artist: "DJ Test", isPlaying, title },
  };
}
