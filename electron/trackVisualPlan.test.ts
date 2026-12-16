import { describe, expect, it } from "vitest";
import type { MediaClip } from "./playerState";
import type { TrackSongContext } from "./trackSourceContracts";
import { buildTrackVisualPlan } from "./trackVisualPlan";

describe("track visual planning", () => {
  it("prioritizes manual and automatic links across the full known track plan", () => {
    const plan = buildTrackVisualPlan({
      clips: [
        clip("manual", 0.5, "track:now", "manual"),
        clip("automatic", 0.9, "track:next", "automatic"),
        clip("fallback", 0.95),
      ],
      contexts: [
        context("track:now", "current", 0),
        context("track:next", "loaded-deck", 1),
        context("track:later", "plan", 2),
      ],
      now: () => 0,
    });

    expect(plan).toMatchObject({
      generatedAt: "1970-01-01T00:00:00.000Z",
      readyTracks: 3,
      totalTracks: 3,
      warmClipId: "automatic",
      warmTrackId: "track:next",
    });
    expect(
      plan.entries.map(({ horizon, reason }) => ({ horizon, reason })),
    ).toEqual([
      { horizon: "now", reason: "manual-link" },
      { horizon: "next", reason: "automatic-link" },
      { horizon: "later", reason: "quality-fallback" },
    ]);
  });

  it("keeps the recent 24 clips out when a compatible alternative exists", () => {
    const plan = buildTrackVisualPlan({
      clips: [clip("recent", 1), clip("fresh", 0.7)],
      contexts: [context("track:later", "plan", 0)],
      recentClipIds: ["recent"],
    });

    expect(plan.entries[0]?.selectedClipId).toBe("fresh");
    expect(plan.warmClipId).toBe("fresh");
    expect(plan.recentWindow).toBe(24);
  });

  it("never replaces a manual mapping with a lower-priority fallback", () => {
    const plan = buildTrackVisualPlan({
      clips: [
        clip("manual-recent", 0.5, "track:manual", "manual"),
        clip("generic", 1),
      ],
      contexts: [context("track:manual", "plan", 0)],
      recentClipIds: ["manual-recent"],
    });

    expect(plan.entries[0]).toMatchObject({
      reason: "manual-link",
      selectedClipId: "manual-recent",
    });
  });

  it("reports missing tracks when the local visual library is empty", () => {
    const plan = buildTrackVisualPlan({
      clips: [],
      contexts: [context("track:missing", "plan", 0)],
    });

    expect(plan).toMatchObject({ missingTracks: 1, readyTracks: 0 });
    expect(plan.entries[0]).toMatchObject({
      reason: "missing",
      status: "missing",
    });
  });

  it("keeps the first imported plan track in the later horizon", () => {
    const plan = buildTrackVisualPlan({
      clips: [clip("prepared", 1)],
      contexts: [context("track:planned", "setlist", 0)],
    });

    expect(plan.entries[0]?.horizon).toBe("later");
    expect(plan.warmTrackId).toBe("track:planned");
  });
});

function context(
  trackId: string,
  source: TrackSongContext["source"],
  position: number,
): TrackSongContext {
  return {
    artist: "DJ Test",
    contextSource: "metadata",
    contextSummary: "driving techno",
    id: `context-${trackId}`,
    lyricsSummary: "",
    position,
    providerId: "traktor",
    searchTerm: "driving techno",
    source,
    summary: "driving techno",
    title: `Title ${position}`,
    trackId,
  };
}

function clip(
  id: string,
  qualityScore: number,
  trackId?: string,
  kind?: "manual" | "automatic",
): MediaClip {
  return {
    assetId: `asset-${id}`,
    durationSeconds: 30,
    id,
    qualityScore,
    source: "provider",
    src: `/media/${id}.mp4`,
    title: id,
    ...(trackId
      ? {
          trackIds: [trackId],
          trackLinks: [
            {
              artist: "DJ Test",
              automatic: kind === "automatic",
              canonicalTrackId: trackId,
              label: trackId,
              manual: kind === "manual",
              sources: [],
              title: trackId,
              trackIds: [trackId],
            },
          ],
        }
      : {}),
  };
}
