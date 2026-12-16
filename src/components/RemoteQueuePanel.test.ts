import { describe, expect, it } from "vitest";
import type { MediaClip } from "../lib/player";
import { nextQueueClip } from "./remoteQueueLogic";

describe("nextQueueClip", () => {
  const clips = [fakeClip("clip-a"), fakeClip("clip-b"), fakeClip("clip-c")];

  it("returns the first clip when no clip is active", () => {
    expect(nextQueueClip(clips, null)?.id).toBe("clip-a");
  });

  it("returns the clip after the active clip", () => {
    expect(nextQueueClip(clips, "clip-b")?.id).toBe("clip-c");
  });

  it("wraps from the last active clip to the first clip", () => {
    expect(nextQueueClip(clips, "clip-c")?.id).toBe("clip-a");
  });

  it("returns null when the only clip is already active", () => {
    expect(nextQueueClip([fakeClip("clip-a")], "clip-a")).toBeNull();
  });

  it("falls back to the first clip when the active id is unknown", () => {
    expect(nextQueueClip(clips, "missing")?.id).toBe("clip-a");
  });
});

function fakeClip(id: string): MediaClip {
  return {
    durationSeconds: 120,
    id,
    source: "provider",
    src: `/media/${id}.mp4`,
    title: id,
  };
}
