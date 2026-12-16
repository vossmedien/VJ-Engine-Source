import { describe, expect, it } from "vitest";
import type { MediaClip } from "../lib/player";
import { buildTrackPregenerationSummary } from "./trackPregenerationSummary";

describe("buildTrackPregenerationSummary", () => {
  it("summarizes the latest run and queued prepared assets", () => {
    const olderRun = runStatus({
      createdAt: "2026-07-06T08:00:00.000Z",
      id: "older",
      tasks: [taskStatus({ title: "Older Track" })],
    });
    const latestRun = runStatus({
      createdAt: "2026-07-06T09:00:00.000Z",
      id: "latest",
      tasks: [
        taskStatus({
          artist: "Faithless",
          curatorAssetIds: ["asset-a", "asset-b"],
          title: "Insomnia",
        }),
        taskStatus({
          eventAssetIds: ["asset-ai"],
          title: "Insomnia",
        }),
        taskStatus({
          curatorStatus: "queued",
          title: "Waiting Track",
        }),
      ],
    });
    const playlistClips: MediaClip[] = [
      clip({ assetId: "asset-b", id: "clip-b" }),
      clip({ id: "asset-ai" }),
      clip({ assetId: "asset-other", id: "clip-other" }),
    ];

    const summary = buildTrackPregenerationSummary({
      playlistClips,
      runs: [olderRun, latestRun],
    });

    expect(summary.latestRun?.id).toBe("latest");
    expect(summary.preparedAssetIds).toEqual([
      "asset-a",
      "asset-b",
      "asset-ai",
    ]);
    expect(summary.queuedAssetIds).toEqual(["asset-b", "asset-ai"]);
    expect(summary.readyTaskCount).toBe(2);
    expect(summary.taskCount).toBe(3);
    expect(summary.trackLabels).toEqual([
      "Insomnia - Faithless",
      "Insomnia",
      "Waiting Track",
    ]);
  });

  it("returns an empty summary without runs", () => {
    expect(
      buildTrackPregenerationSummary({
        playlistClips: [],
        runs: [],
      }),
    ).toMatchObject({
      latestRun: null,
      preparedAssetIds: [],
      queuedAssetIds: [],
      readyTaskCount: 0,
      taskCount: 0,
      trackLabels: [],
    });
  });
});

function runStatus(
  overrides: Partial<TrackPregenerationRunStatus>,
): TrackPregenerationRunStatus {
  return {
    createdAt: "2026-07-06T09:00:00.000Z",
    id: "trackpre_test",
    status: "completed",
    tasks: [],
    ...overrides,
  };
}

function taskStatus(
  overrides: Partial<TrackPregenerationTaskStatus["trackContext"]> &
    Partial<Omit<TrackPregenerationTaskStatus, "trackContext">>,
): TrackPregenerationTaskStatus {
  const { artist, title, ...taskOverrides } = overrides;

  return {
    id: `task_${title ?? "track"}`,
    trackContext: {
      artist: artist ?? "",
      contextSource: "metadata",
      contextSummary: "",
      id: `ctx_${title ?? "track"}`,
      isPlaying: false,
      lyricsSummary: "",
      position: 0,
      providerId: "manual-setlist",
      searchTerm: title ?? "Track",
      source: "setlist",
      summary: title ?? "Track",
      title: title ?? "Track",
      trackId: `track_${title ?? "track"}`,
    },
    ...taskOverrides,
  };
}

function clip(overrides: Partial<MediaClip>): MediaClip {
  return {
    durationSeconds: 30,
    id: "clip",
    source: "provider",
    src: "/clip.mp4",
    title: "Clip",
    ...overrides,
  };
}
