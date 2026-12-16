import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import {
  RemoteCreatePanel,
  RemoteCreateActivityBar,
} from "./RemoteCreatePanel";
import {
  buildPendingOperationActivityItem,
  type OperationActivityItem,
} from "./operationActivity";

type ActivityBarProps = Parameters<typeof RemoteCreateActivityBar>[0];

describe("RemoteCreateActivityBar", () => {
  it("keeps only the primary create tabs in the phone workflow", () => {
    const markup = renderToStaticMarkup(
      <RemoteCreatePanel
        beatClockState={null}
        libraryClips={[]}
        messages={de}
        playlistClips={[]}
        token="remote-token"
      />,
    );

    expect(markup).toContain(de.remote.createTabs.autopilot);
    expect(markup).toContain(de.remote.createTabs.upload);
    expect(markup).toContain(de.remote.createTabs.ai);
    expect(markup).toContain("remote-create-mode-header");
    expect(markup).toContain(de.remote.createModeDetails.autopilot);
    expect(markup).toContain(de.remote.createModeReady);
    expect(markup).toContain('class="remote-track-disclosure"');
    expect(markup).not.toContain('class="remote-track-disclosure" open');
    expect(markup.match(/class="remote-create-tab(?: active)?"/g)).toHaveLength(
      3,
    );
  });

  it("keeps the idle operations entry point visible on phone", () => {
    const markup = renderBar();

    expect(markup).toContain("remote-create-activity-bar idle quiet");
    expect(markup).toContain(de.operations.operationSummaryIdle);
    expect(markup).toContain(de.operations.operationDetails);
    expect(markup).not.toContain(de.operations.cancelAllRuns);
  });

  it("shows active counters and cancel actions for running operations", () => {
    const markup = renderBar({
      activity: {
        activeOperations: [
          fakeOperation({ id: "run-1", kind: "autopilot", progress: 0.5 }),
          fakeOperation({ id: "run-2", kind: "ai", title: "KI" }),
          fakeOperation({ id: "run-3", kind: "upload" }),
        ],
        ai: 1,
        autopilot: 1,
        operations: 3,
        recentOperations: [],
        trackPregenerationRuns: [],
        upload: 1,
      },
    });

    expect(markup).toContain("remote-create-activity-bar active");
    expect(markup).toContain("3 Vorgänge aktiv.");
    expect(markup).toContain(de.operations.cancelAllRuns);
    expect(markup).toContain("remote-create-activity-progress");
    expect(markup).toContain("scaleX(0.5)");
    expect(markup).toContain(`aria-label="Abbrechen: KI"`);
    expect(markup).toContain(
      de.operations.operationMore.replace("{count}", "1"),
    );
  });

  it("shows the pending cancellation state in the phone activity bar", () => {
    const markup = renderBar({
      activity: {
        activeOperations: [
          fakeOperation({ id: "run-1", kind: "ai", title: "KI" }),
        ],
        ai: 1,
        autopilot: 0,
        operations: 1,
        recentOperations: [],
        trackPregenerationRuns: [],
        upload: 0,
      },
      cancellingId: "run-1",
    });

    expect(markup).toContain(de.operations.cancelRunPending);
    expect(markup).toContain("remote-create-activity-cancel cancelling");
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain(
      `aria-label="${de.operations.cancelRunPending}: KI"`,
    );
  });

  it("shows local start feedback without fake cancel actions", () => {
    const pending = buildPendingOperationActivityItem("event", de);
    const markup = renderBar({
      activity: {
        activeOperations: [pending],
        ai: 0,
        autopilot: 1,
        operations: 1,
        recentOperations: [],
        trackPregenerationRuns: [],
        upload: 0,
      },
    });

    expect(markup).toContain("remote-create-activity-bar active");
    expect(markup).toContain("remote-create-activity-pending");
    expect(markup).toContain(de.operations.pendingStartDetail);
    expect(markup).not.toContain(de.operations.cancelAllRuns);
    expect(markup).not.toContain(`aria-label="${de.operations.cancelRun}`);
  });

  it("shows the latest operation while idle and keeps details reachable", () => {
    const markup = renderBar({
      activity: {
        activeOperations: [],
        ai: 0,
        autopilot: 0,
        operations: 0,
        recentOperations: [
          fakeOperation({
            id: "done-1",
            status: "completed",
            title: "KI Clip",
          }),
        ],
        trackPregenerationRuns: [],
        upload: 0,
      },
    });

    expect(markup).toContain(de.operations.operationLatestShort);
    expect(markup).toContain("KI Clip");
    expect(markup).toContain(de.operations.operationDetails);
    expect(markup).not.toContain(de.operations.operationActiveShort);
    expect(markup).not.toContain(de.operations.cancelAllRuns);
  });

  it("keeps notices visible without showing idle counters", () => {
    const markup = renderBar({
      notice: de.operations.feedback.cancelRequested,
    });

    expect(markup).toContain("remote-create-activity-bar idle");
    expect(markup).toContain(de.operations.feedback.cancelRequested);
    expect(markup).not.toContain(de.operations.operationActiveShort);
  });
});

function renderBar(overrides: Partial<ActivityBarProps> = {}): string {
  return renderToStaticMarkup(
    <RemoteCreateActivityBar
      activity={{
        activeOperations: [],
        ai: 0,
        autopilot: 0,
        operations: 0,
        recentOperations: [],
        trackPregenerationRuns: [],
        upload: 0,
      }}
      cancellingAll={false}
      cancellingId=""
      error=""
      messages={de}
      notice=""
      operationsOpen={false}
      onCancelAll={vi.fn()}
      onCancelOperation={vi.fn()}
      onOpenOperations={vi.fn()}
      {...overrides}
    />,
  );
}

function fakeOperation(
  overrides: Partial<OperationActivityItem> = {},
): OperationActivityItem {
  return {
    createdAt: "2026-07-04T10:00:00.000Z",
    detail: "YouTube",
    id: "operation-1",
    kind: "discovery",
    status: "running",
    title: de.operations.tabDiscovery,
    ...overrides,
  };
}
