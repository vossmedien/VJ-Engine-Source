import { describe, expect, it } from "vitest";

describe("live track check playlist summary", () => {
  it("reports duplicate ids, assets, and normalized title fingerprints", async () => {
    const helper = await importPlaylistHelper();
    const summary = helper.summarizePlaylistDuplicates({
      playlist: [
        clip("clip-a", "asset-a", "AI Warehouse Crowd. Style: photorealistic"),
        clip("clip-a", "asset-b", "Different"),
        clip("clip-c", "asset-a", "Other"),
        clip("clip-d", "asset-d", "Warehouse Crowd. Lighting: club lights"),
      ],
    });

    expect(summary).toMatchObject({
      duplicateAssetIds: ["asset-a"],
      duplicateClipIds: ["clip-a"],
      duplicateCount: 3,
      duplicateFingerprints: ["provider:warehouse crowd"],
      playlistCount: 4,
    });
  });
});

type PlaylistHelper = {
  summarizePlaylistDuplicates: (playerState: unknown) => {
    duplicateAssetIds: string[];
    duplicateClipIds: string[];
    duplicateCount: number;
    duplicateFingerprints: string[];
    playlistCount: number;
  };
};

async function importPlaylistHelper(): Promise<PlaylistHelper> {
  // @ts-expect-error The smoke helper is intentionally plain ESM JavaScript.
  return import("../scripts/live-track-check-playlist.mjs") as Promise<PlaylistHelper>;
}

function clip(id: string, assetId: string, title: string) {
  return {
    assetId,
    id,
    providerId: "provider",
    title,
  };
}
