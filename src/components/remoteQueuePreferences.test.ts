import { describe, expect, it } from "vitest";
import {
  readRemoteQueuePreferences,
  writeRemoteQueuePreferences,
} from "./remoteQueuePreferences";

describe("remoteQueuePreferences", () => {
  it("uses playlist defaults when no browser storage is available", () => {
    expect(readRemoteQueuePreferences(null)).toEqual({
      filterId: "ready",
      librarySearchQuery: "",
      mode: "playlist",
      playlistSearchQuery: "",
    });
  });

  it("reads a valid persisted phone media state", () => {
    const storage = fakeStorage({
      "vj-engine.remote.queue.filter": "ai",
      "vj-engine.remote.queue.library-search": "library crowd",
      "vj-engine.remote.queue.mode": "library",
      "vj-engine.remote.queue.playlist-search": "playlist club",
    });

    expect(readRemoteQueuePreferences(storage)).toEqual({
      filterId: "ai",
      librarySearchQuery: "library crowd",
      mode: "library",
      playlistSearchQuery: "playlist club",
    });
  });

  it("uses the old shared phone search value as migration fallback", () => {
    const storage = fakeStorage({
      "vj-engine.remote.queue.mode": "library",
      "vj-engine.remote.queue.search": "club crowd",
    });

    expect(readRemoteQueuePreferences(storage)).toEqual({
      filterId: "ready",
      librarySearchQuery: "club crowd",
      mode: "library",
      playlistSearchQuery: "club crowd",
    });
  });

  it("ignores invalid persisted values", () => {
    const storage = fakeStorage({
      "vj-engine.remote.queue.filter": "broken",
      "vj-engine.remote.queue.library-search": "y".repeat(140),
      "vj-engine.remote.queue.mode": "grid",
      "vj-engine.remote.queue.playlist-search": "x".repeat(140),
    });

    expect(readRemoteQueuePreferences(storage)).toEqual({
      filterId: "ready",
      librarySearchQuery: "y".repeat(120),
      mode: "playlist",
      playlistSearchQuery: "x".repeat(120),
    });
  });

  it("writes the current phone media state", () => {
    const storage = fakeStorage();

    writeRemoteQueuePreferences(
      {
        filterId: "youtube",
        librarySearchQuery: "festival",
        mode: "library",
        playlistSearchQuery: "rave",
      },
      storage,
    );

    expect(storage.getItem("vj-engine.remote.queue.mode")).toBe("library");
    expect(storage.getItem("vj-engine.remote.queue.filter")).toBe("youtube");
    expect(storage.getItem("vj-engine.remote.queue.library-search")).toBe(
      "festival",
    );
    expect(storage.getItem("vj-engine.remote.queue.playlist-search")).toBe(
      "rave",
    );
  });
});

function fakeStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));

  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}
