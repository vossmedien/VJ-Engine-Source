import { describe, expect, it } from "vitest";
import { eventSetVersionSchema } from "./eventSetContracts";

describe("eventSetVersionSchema capacity", () => {
  it("accepts a complete 500-track snapshot and rejects 501 tracks", () => {
    const tracks = Array.from({ length: 501 }, (_, position) => ({
      id: `00000000-0000-4000-8000-${String(position).padStart(12, "0")}`,
      position,
      canonicalKey: `meta:v1:${String(position).padStart(64, "0")}`,
      recordingMbid: null,
      isrcs: [],
      trackName: `Track ${position + 1}`,
      artistName: "Capacity Artist",
      albumName: null,
      originalYear: null,
      durationMs: 180_000,
      providerRefs: {},
      metadataProvenance: [],
    }));
    const version = {
      contractVersion: 1,
      id: "11111111-1111-4111-8111-111111111111",
      eventSetId: "22222222-2222-4222-8222-222222222222",
      versionNumber: 1,
      status: "PUBLISHED",
      sourceType: "playlist",
      sourceRefId: "capacity-playlist",
      prompt: null,
      vjBrief: "Moving crowd footage",
      trackCount: 500,
      contentHash: "a".repeat(64),
      publishedAt: "2026-07-15T20:00:00.000Z",
      tracks: tracks.slice(0, 500),
    };
    expect(eventSetVersionSchema.safeParse(version).success).toBe(true);
    expect(
      eventSetVersionSchema.safeParse({
        ...version,
        trackCount: 501,
        tracks,
      }).success,
    ).toBe(false);
  });
});
