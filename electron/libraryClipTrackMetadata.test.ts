import { describe, expect, it } from "vitest";
import { libraryClipTrackMetadata } from "./libraryClipTrackMetadata";

const legacyMetadata = JSON.stringify({
  provider: {
    metadata: {
      track_ids: ["spotify:track:a", "spotify:track:b"],
      track_context: {
        artist: "Legacy Artist",
        title: "Legacy Title",
      },
    },
  },
});

describe("libraryClipTrackMetadata", () => {
  it("uses current structured links instead of stale upload metadata", () => {
    const metadata = libraryClipTrackMetadata({
      metadata_json: legacyMetadata,
      track_contexts: JSON.stringify({
        artist: "Current Artist",
        title: "Current Title",
      }),
      track_ids: "canonical:a,spotify:track:a",
      track_links_json: null,
      track_link_revision: 2,
      track_links_authoritative: 1,
    });

    expect(metadata.trackIds).toEqual(["canonical:a", "spotify:track:a"]);
    expect(metadata.trackIds).not.toContain("spotify:track:b");
    expect(metadata.trackLabels).toEqual(["Current Artist - Current Title"]);
  });

  it("keeps an explicitly cleared structured assignment empty", () => {
    const metadata = libraryClipTrackMetadata({
      metadata_json: legacyMetadata,
      track_contexts: null,
      track_ids: null,
      track_links_json: "[]",
      track_link_revision: 3,
      track_links_authoritative: 1,
    });

    expect(metadata.trackIds).toBeUndefined();
    expect(metadata.trackLabels).toBeUndefined();
    expect(metadata.trackLinks).toBeUndefined();
    expect(metadata.trackLinkRevision).toBe(3);
  });

  it("does not treat unstructured provider metadata as an assignment", () => {
    const metadata = libraryClipTrackMetadata({
      metadata_json: legacyMetadata,
      track_contexts: null,
      track_ids: null,
      track_links_json: null,
      track_link_revision: 0,
      track_links_authoritative: 0,
    });

    expect(metadata.trackIds).toBeUndefined();
    expect(metadata.trackLabels).toBeUndefined();
  });
});
