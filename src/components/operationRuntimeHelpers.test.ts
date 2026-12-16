import { describe, expect, it } from "vitest";
import {
  cancelStatusFromResult,
  collectCancellationIds,
  operationCancelRoute,
} from "./operationRuntimeHelpers";

describe("operation runtime helpers", () => {
  it("reads cancellation status from direct ipc responses", () => {
    expect(cancelStatusFromResult({ status: "cancelled" })).toBe("cancelled");
  });

  it("reads cancellation status from remote endpoint payloads", () => {
    expect(cancelStatusFromResult({ run: { status: "cancelled" } })).toBe(
      "cancelled",
    );
    expect(cancelStatusFromResult({ job: { status: "cancelled" } })).toBe(
      "cancelled",
    );
    expect(cancelStatusFromResult({ file: { status: "cancelled" } })).toBe(
      "cancelled",
    );
  });

  it("returns an empty status for unknown payloads", () => {
    expect(cancelStatusFromResult(null)).toBe("");
    expect(cancelStatusFromResult({ run: null })).toBe("");
  });

  it("routes operation cancellation to the owning backend", () => {
    expect(operationCancelRoute(operation({ kind: "upload" }))).toBe("upload");
    expect(operationCancelRoute(operation({ kind: "ai" }))).toBe("ai-video");
    expect(operationCancelRoute(operation({ kind: "discovery" }))).toBe(
      "curator",
    );
    expect(operationCancelRoute(operation({ kind: "autopilot" }))).toBe(
      "event-mode",
    );
    expect(
      operationCancelRoute(
        operation({
          kind: "autopilot",
          operationType: "track-pregeneration",
        }),
      ),
    ).toBe("track-pregeneration");
    expect(
      operationCancelRoute(
        operation({
          kind: "autopilot",
          operationType: "set-autopilot",
        }),
      ),
    ).toBe("curator");
    expect(
      operationCancelRoute(
        operation({
          kind: "autopilot",
          operationType: "set-autopilot-continuation",
        }),
      ),
    ).toBe("curator");
  });

  it("does not cancel track pregeneration child event runs twice", () => {
    const ids = collectCancellationIds({
      aiJobs: [],
      curatorRuns: [],
      eventRuns: [eventRun("event-child"), eventRun("event-manual")],
      trackPregenerationRuns: [
        {
          createdAt: "2026-07-04T10:00:00.000Z",
          id: "trackpre-1",
          status: "running",
          tasks: [
            {
              eventRunId: "event-child",
              eventStatus: "running",
              id: "task-1",
              trackContext: trackContext(),
            },
          ],
        },
      ],
      tracker: null,
    });

    expect([...ids.trackPregenerationRunIds]).toEqual(["trackpre-1"]);
    expect([...ids.eventRunIds]).toEqual(["event-manual"]);
  });
});

function operation(
  overrides: Partial<import("./operationActivity").OperationActivityItem>,
): import("./operationActivity").OperationActivityItem {
  return {
    createdAt: "2026-07-04T10:00:00.000Z",
    detail: "",
    id: "operation-1",
    kind: "discovery",
    status: "running",
    title: "Operation",
    ...overrides,
  };
}

function eventRun(id: string): EventModeRunStatus {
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

function trackContext(): TrackProvidersStatus["songContexts"][number] {
  return {
    artist: "Artist",
    contextSource: "metadata",
    contextSummary: "",
    id: "context-1",
    lyricsSummary: "",
    position: 0,
    providerId: "spotify",
    searchTerm: "track",
    source: "queue",
    summary: "track",
    title: "Track",
    trackId: "spotify:track",
  };
}
