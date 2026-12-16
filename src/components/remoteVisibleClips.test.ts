import { describe, expect, it } from "vitest";
import type { MediaClip } from "../lib/player";
import { isRemoteVisibleClip, remoteVisibleClips } from "./remoteVisibleClips";

describe("remoteVisibleClips", () => {
  it("keeps real media and hides local demo placeholders", () => {
    const clips = [
      fakeClip("youtube", "provider"),
      fakeClip("color-bars-b", "local-demo"),
      fakeClip("invalid-diagnostic", "diagnostic"),
    ];

    expect(remoteVisibleClips(clips).map((clip) => clip.id)).toEqual([
      "youtube",
    ]);
  });

  it("treats only provider assets as visible in phone media surfaces", () => {
    expect(isRemoteVisibleClip(fakeClip("real", "provider"))).toBe(true);
    expect(isRemoteVisibleClip(fakeClip("demo", "local-demo"))).toBe(false);
    expect(isRemoteVisibleClip(fakeClip("diag", "diagnostic"))).toBe(false);
  });
});

function fakeClip(id: string, source: MediaClip["source"]): MediaClip {
  return {
    durationSeconds: 12,
    id,
    source,
    src: `/media/${id}.mp4`,
    title: id,
  };
}
