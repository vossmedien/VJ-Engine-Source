import { describe, expect, it } from "vitest";

describe("live track check pregeneration summary", () => {
  it("reports task sources and detects queue or setlist coverage", async () => {
    const helper = await loadHelper();
    const pregeneration = {
      includeAi: true,
      requestedMaxTracks: 5,
      run: {
        status: "running",
        tasks: [
          task("spotify:track:now", "current"),
          task("spotify:track:next", "queue"),
          task("spotify:track:playlist", "setlist"),
        ],
      },
    };
    const summary = helper.summarizePregeneration(pregeneration, 3);

    expect(summary).toMatchObject({
      aiRequested: true,
      aiTasksReady: true,
      expectedTasks: 3,
      statusOk: true,
      tasksReady: true,
    });
    expect(summary.taskStatuses[0]).toMatchObject({
      curatorAssetCount: 1,
      curatorSummary: { readyAssetIds: 1 },
    });
    expect(
      summary.taskStatuses.map(
        (status: { source: string | null }) => status.source,
      ),
    ).toEqual(["current", "queue", "setlist"]);
    expect(helper.pregenerationCoversTrackSource(pregeneration, "queue")).toBe(
      true,
    );
    expect(
      helper.pregenerationCoversTrackSource(pregeneration, "setlist"),
    ).toBe(true);
    expect(
      helper.pregenerationCoversTrackSource(pregeneration, "recognized"),
    ).toBe(false);
  });

  it("builds source-count checks for multiple upcoming tracks", async () => {
    const helper = await loadHelper();
    const pregeneration = {
      run: {
        tasks: [
          task("spotify:track:now", "current"),
          task("spotify:track:next", "queue"),
          task("spotify:track:later", "queue"),
        ],
      },
    };

    expect(helper.pregenerationSourceCount(pregeneration, "queue")).toBe(2);
    expect(
      helper.pregenerationSourceCountChecks(pregeneration, [
        { source: "queue", count: 2 },
        { source: "setlist", count: 1 },
      ]),
    ).toEqual({
      pregenerationSourceCount_queue_2: true,
      pregenerationSourceCount_setlist_1: false,
    });
  });

  it("accepts timeout cancellation after each track has a successful source", async () => {
    const helper = await loadHelper();
    const pregeneration = {
      cancelledAfterTimeout: true,
      includeAi: true,
      requestedMaxTracks: 1,
      run: {
        status: "cancelled",
        tasks: [task("manual-track", "setlist")],
      },
    };
    const summary = helper.summarizePregeneration(pregeneration, 1);

    expect(summary).toMatchObject({
      aiTasksReady: true,
      status: "cancelled",
      statusOk: true,
      tasksReady: true,
    });
  });

  it("rejects timeout cancellation when no source completed", async () => {
    const helper = await loadHelper();
    const pregeneration = {
      cancelledAfterTimeout: true,
      includeAi: false,
      requestedMaxTracks: 1,
      run: {
        status: "cancelled",
        tasks: [
          {
            curatorStatus: "running",
            trackContext: {
              source: "setlist",
              title: "unfinished",
              trackId: "manual-track",
            },
          },
        ],
      },
    };
    const summary = helper.summarizePregeneration(pregeneration, 1);

    expect(summary).toMatchObject({
      statusOk: false,
      tasksReady: true,
    });
  });
});

function task(trackId: string, source: string) {
  return {
    curatorAssetIds: [`asset_curator_${source}`],
    curatorSummary: {
      ready_asset_ids: [`asset_curator_${source}`],
    },
    curatorStatus: "running",
    eventAssetIds: [`asset_${source}`],
    eventJobIds: [`job_${source}`],
    eventStatus: "completed",
    trackContext: {
      source,
      title: `${source} track`,
      trackId,
    },
  };
}

async function loadHelper(): Promise<{
  pregenerationCoversTrackSource: (
    pregeneration: unknown,
    source: string,
  ) => boolean;
  pregenerationSourceCount: (pregeneration: unknown, source: string) => number;
  pregenerationSourceCountChecks: (
    pregeneration: unknown,
    requirements: Array<{ source: string; count: number }>,
  ) => Record<string, boolean>;
  summarizePregeneration: (
    pregeneration: unknown,
    songContextCount: number,
  ) => {
    aiRequested: boolean;
    aiTasksReady: boolean;
    expectedTasks: number;
    status: string;
    statusOk: boolean;
    taskCount: number;
    tasksReady: boolean;
    taskStatuses: Array<{ source: string | null }>;
  };
}> {
  // @ts-expect-error Node helper modules are runtime-tested through Vitest.
  return import("../scripts/live-track-check-pregeneration.mjs");
}
