import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import {
  buildPendingOperationActivityItem,
  buildOperationActivityItems,
  isActiveManualAiJob,
  isActiveOperation,
  isPendingOperationActivityItem,
} from "./operationActivity";

describe("operation activity", () => {
  it("builds cancellable activity without duplicating event AI child jobs", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [
        fakeAiJob({
          createdAt: "2026-07-04T10:03:00.000Z",
          eventRunId: "event-1",
          id: "ai-event-child",
        }),
        fakeAiJob({
          createdAt: "2026-07-04T10:03:30.000Z",
          eventRunId: "event-1",
          id: "ai-event-child-ready",
          status: "completed",
        }),
        fakeAiJob({
          createdAt: "2026-07-04T10:02:00.000Z",
          id: "ai-manual",
        }),
      ],
      curatorRuns: [
        {
          createdAt: "2026-07-04T10:01:00.000Z",
          id: "discovery-1",
          providers: ["youtube"],
          status: "running",
          style: "techno crowd",
        },
      ],
      eventRuns: [
        {
          createdAt: "2026-07-04T10:04:00.000Z",
          estimatedCostUsd: 0.8,
          id: "event-1",
          jobIds: ["ai-event-child", "ai-event-child-ready"],
          mock: true,
          presetIds: ["club"],
          prompts: [],
          seconds: 8,
          status: "queued",
          trackContext: {},
        },
      ],
      messages: de,
      uploadFiles: [
        {
          createdAt: "2026-07-04T10:05:00.000Z",
          id: "upload-1",
          name: "phone.mov",
          playNext: true,
          sizeBytes: 1024,
          status: "processing",
        },
      ],
    });

    expect(activity.map((item) => item.id)).toEqual([
      "upload-1",
      "event-1",
      "ai-manual",
      "discovery-1",
    ]);
    expect(activity[0].kind).toBe("upload");
    expect(activity[1].detail).toBe("1/2 KI-Clips fertig · kostenfrei");
    expect(activity[1].progress).toBe(0.5);
    expect(activity.every(isActiveOperation)).toBe(true);
    expect(isActiveManualAiJob(fakeAiJob({ eventRunId: "event-1" }))).toBe(
      false,
    );
  });

  it("labels manual mock AI jobs as cost-free", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [
        fakeAiJob({ id: "ai-mock", mock: true }),
        fakeAiJob({
          createdAt: "2026-07-04T09:59:00.000Z",
          id: "ai-paid",
          mock: false,
        }),
      ],
      curatorRuns: [],
      eventRuns: [],
      messages: de,
    });

    expect(activity.map((item) => item.detail)).toEqual([
      "8s · kostenfrei",
      "8s · $0.80",
    ]);
  });

  it("shows completed discovery result numbers in recent activity", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [],
      curatorRuns: [
        {
          createdAt: "2026-07-04T10:01:00.000Z",
          id: "discovery-done",
          providers: ["youtube"],
          status: "completed",
          style: "techno crowd",
          summary: {
            candidates_selected: 9,
            downloads_attempted: 4,
            ready_assets: 21,
          },
        },
      ],
      eventRuns: [],
      messages: de,
    });

    expect(activity[0].detail).toBe(
      "4 Downloads, 9 Kandidaten, 21 Clips bereit.",
    );
  });

  it("shows set autopilot continuations as autopilot activity", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [],
      curatorRuns: [
        {
          createdAt: "2026-07-04T10:02:00.000Z",
          id: "autopilot-continuation",
          operationAttempt: 2,
          operationMaxAttempts: 3,
          operationMissingDurationSeconds: 3600,
          operationScope: "set-autopilot-continuation",
          providers: ["youtube"],
          status: "running",
          style: "club crowd",
        },
      ],
      eventRuns: [],
      messages: de,
    });

    expect(activity[0]).toMatchObject({
      detail: "Versuch 2/3 · 60 Min. fehlen noch.",
      kind: "autopilot",
      operationType: "set-autopilot-continuation",
      title: "Autopilot-Nachfüllung",
    });
    expect(isActiveOperation(activity[0])).toBe(true);
  });

  it("shows initial set autopilot discovery as autopilot activity", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [],
      curatorRuns: [
        {
          createdAt: "2026-07-04T10:01:00.000Z",
          id: "set-autopilot",
          operationScope: "set-autopilot",
          providers: ["youtube"],
          status: "running",
          style: "club crowd",
        },
      ],
      eventRuns: [],
      messages: de,
    });

    expect(activity[0]).toMatchObject({
      detail: "YouTube",
      kind: "autopilot",
      operationType: "set-autopilot",
      title: de.operations.tabAutopilot,
    });
  });

  it("keeps refill result numbers visible after completion", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [],
      curatorRuns: [
        {
          createdAt: "2026-07-04T10:02:00.000Z",
          id: "autopilot-continuation-done",
          operationAttempt: 1,
          operationMaxAttempts: 3,
          operationMissingDurationSeconds: 5400,
          operationScope: "set-autopilot-continuation",
          providers: ["youtube"],
          status: "completed",
          style: "club crowd",
          summary: {
            candidates_selected: 3,
            downloads_attempted: 2,
            ready_assets: 21,
          },
        },
      ],
      eventRuns: [],
      messages: de,
    });

    expect(activity[0].detail).toBe(
      "Versuch 1/3 · 90 Min. fehlen noch. " +
        "2 Downloads, 3 Kandidaten, 21 Clips bereit.",
    );
  });

  it("shows when the final refill attempt has been reached", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [],
      curatorRuns: [
        {
          createdAt: "2026-07-04T10:02:00.000Z",
          id: "autopilot-continuation-final",
          operationAttempt: 3,
          operationMaxAttempts: 3,
          operationMissingDurationSeconds: 1800,
          operationScope: "set-autopilot-continuation",
          providers: ["youtube"],
          status: "completed",
          style: "club crowd",
          summary: {
            candidates_selected: 0,
            downloads_attempted: 0,
            ready_assets: 21,
          },
        },
      ],
      eventRuns: [],
      messages: de,
    });

    expect(activity[0].detail).toBe(
      "Versuch 3/3 · 30 Min. fehlen noch. " +
        "Letzter Nachfüllversuch erreicht; prüfe die Playlist-Füllung. " +
        "0 Downloads, 0 Kandidaten, 21 Clips bereit.",
    );
  });

  it("builds upload activity from all backend sessions", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [],
      curatorRuns: [],
      eventRuns: [],
      messages: de,
      uploadSessions: [
        {
          expiresAt: "2026-07-04T10:30:00.000Z",
          files: [
            {
              createdAt: "2026-07-04T10:06:00.000Z",
              id: "file-remote",
              name: "remote.mov",
              playNext: true,
              sizeBytes: 1024,
              status: "uploading",
            },
          ],
          id: "upload-remote",
        },
      ],
    });

    expect(activity).toHaveLength(1);
    expect(activity[0].id).toBe("file-remote");
    expect(activity[0].uploadSessionId).toBe("upload-remote");
    expect(activity[0].uploadToken).toBeUndefined();
    expect(isActiveOperation(activity[0])).toBe(true);
  });

  it("builds cancellable pending activity while the start request is in flight", () => {
    const pending = buildPendingOperationActivityItem("event", de);

    expect(pending.kind).toBe("autopilot");
    expect(pending.status).toBe("running");
    expect(pending.title).toBe(de.operations.tabAutopilot);
    expect(pending.detail).toBe("Start wird vorbereitet.");
    expect(isPendingOperationActivityItem(pending)).toBe(true);
  });

  it("folds track pregeneration child discovery into autopilot activity", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [],
      curatorRuns: [
        {
          createdAt: "2026-07-04T10:01:00.000Z",
          id: "curator-child",
          operationParentId: "trackpre-1",
          operationScope: "track-pregeneration",
          operationTitle: "Current Song",
          providers: ["youtube"],
          status: "running",
          style: "techno crowd",
        },
      ],
      eventRuns: [],
      messages: de,
      trackPregenerationRuns: [
        {
          createdAt: "2026-07-04T10:00:00.000Z",
          id: "trackpre-1",
          status: "running",
          tasks: [
            fakePregenerationTask("current", "completed"),
            fakePregenerationTask("next", "running"),
          ],
        },
      ],
    });

    expect(activity).toHaveLength(1);
    expect(activity[0].id).toBe("trackpre-1");
    expect(activity[0].kind).toBe("autopilot");
    expect(activity[0].operationType).toBe("track-pregeneration");
    expect(activity[0].progress).toBe(0.5);
    expect(activity[0].detail).toBe("Quellen-Clips: 1/2 Fertig");
  });

  it("counts discovery and AI progress separately for track pregeneration", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [],
      curatorRuns: [],
      eventRuns: [],
      messages: de,
      trackPregenerationRuns: [
        {
          createdAt: "2026-07-04T10:00:00.000Z",
          id: "trackpre-1",
          status: "running",
          tasks: [fakePregenerationTask("current", "completed", "running")],
        },
      ],
    });

    expect(activity[0].progress).toBe(0.5);
    expect(activity[0].detail).toBe(
      "Quellen-Clips: 1/1 Fertig · KI-Clips: 0/1 Fertig",
    );
  });

  it("shows discovery diagnostics inside track pregeneration activity", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [],
      curatorRuns: [],
      eventRuns: [],
      messages: de,
      trackPregenerationRuns: [
        {
          createdAt: "2026-07-04T10:00:00.000Z",
          id: "trackpre-1",
          status: "running",
          tasks: [
            fakePregenerationTask(
              "Drama Track",
              "completed",
              undefined,
              undefined,
              {
                candidate_status_counts: {
                  "duration-filtered": 5,
                  "previous-error": 4,
                },
                candidates_selected: 0,
                downloads_attempted: 0,
                ready_asset_ids: ["asset-reused"],
                ready_assets: 18,
              },
            ),
          ],
        },
      ],
    });

    expect(activity[0].detail).toBe(
      "Quellen-Clips: 1/1 Fertig · Discovery: " +
        "Drama Track: 1 Clip, Drama Track: duration-filtered 5, " +
        "Drama Track: previous-error 4",
    );
  });

  it("folds track pregeneration event runs into the parent activity", () => {
    const activity = buildOperationActivityItems({
      aiJobs: [],
      curatorRuns: [],
      eventRuns: [fakeEventRun("event-child"), fakeEventRun("event-manual")],
      messages: de,
      trackPregenerationRuns: [
        {
          createdAt: "2026-07-04T10:01:00.000Z",
          id: "trackpre-1",
          status: "running",
          tasks: [
            fakePregenerationTask(
              "current",
              undefined,
              "running",
              "event-child",
            ),
          ],
        },
      ],
    });

    expect(activity.map((item) => item.id)).toEqual([
      "trackpre-1",
      "event-manual",
    ]);
  });
});

function fakeAiJob(
  overrides: Partial<AiVideoJobStatus> = {},
): AiVideoJobStatus {
  return {
    aspectRatio: "16:9",
    createdAt: "2026-07-04T10:00:00.000Z",
    estimatedCostUsd: 0.8,
    id: "ai-1",
    mock: true,
    model: "fake",
    playNext: true,
    prompt: "club crowd",
    providerId: "ai-google",
    seconds: 8,
    source: "manual",
    status: "running",
    ...overrides,
  };
}

function fakePregenerationTask(
  title: string,
  curatorStatus: TrackPregenerationTaskStatus["curatorStatus"],
  eventStatus?: TrackPregenerationTaskStatus["eventStatus"],
  eventRunId?: string,
  curatorSummary?: unknown,
): TrackPregenerationTaskStatus {
  return {
    curatorSummary,
    curatorStatus,
    eventRunId,
    eventStatus,
    id: `task-${title}`,
    trackContext: {
      artist: "Artist",
      contextSource: "metadata",
      contextSummary: "",
      id: `context-${title}`,
      lyricsSummary: "",
      position: 0,
      providerId: "spotify",
      searchTerm: title,
      source: "queue",
      summary: title,
      title,
      trackId: `spotify:${title}`,
    },
  };
}

function fakeEventRun(id: string): EventModeRunStatus {
  return {
    createdAt: "2026-07-04T10:00:00.000Z",
    estimatedCostUsd: 0.8,
    id,
    jobIds: [],
    mock: true,
    presetIds: ["club"],
    prompts: [],
    seconds: 8,
    status: "running",
    trackContext: {},
  };
}
