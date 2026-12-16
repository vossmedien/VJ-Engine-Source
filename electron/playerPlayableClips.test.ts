import { describe, expect, it } from "vitest";
import { trackContextLockedClipIds } from "./playerPlayableClips";
import type { MediaClip } from "./playerTypes";

describe("trackContextLockedClipIds", () => {
  it("excludes a structured manually linked upload for another track", () => {
    const linkedUpload: MediaClip = {
      durationSeconds: 8,
      id: "manual-upload-linked",
      providerId: "uploads",
      source: "provider",
      src: "/manual-upload-linked.mp4",
      title: "Manual Upload for Old Track",
      trackIds: ["spotify:track:old"],
      trackLinks: [
        {
          artist: "Old Artist",
          automatic: false,
          canonicalTrackId: "canonical:old",
          label: "Old Artist - Old Track",
          manual: true,
          sources: [{ id: "uploads:manual", kind: "manual", score: 100 }],
          title: "Old Track",
          trackIds: ["canonical:old", "spotify:track:old"],
        },
      ],
    };

    const excluded = trackContextLockedClipIds(
      [linkedUpload],
      {
        id: "canonical:current",
        title: "Current Track",
        trackId: "spotify:track:current",
      },
      new Set(),
    );

    expect(excluded).toEqual(new Set([linkedUpload.id]));
  });
});
