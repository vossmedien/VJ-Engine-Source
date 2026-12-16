import { describe, expect, it, vi } from "vitest";
import { de } from "../i18n/de";
import { startOperationsEventRun } from "./operationsEventRunAction";
import type { PendingOperationTracker } from "./operationRuntimeHelpers";

describe("startOperationsEventRun", () => {
  it("does not start a paid AI run after pending start was cancelled", async () => {
    const startEventModeRun = vi.fn();
    const reload = vi.fn(async () => undefined);
    const pendingOperationTrackerRef = {
      current: null as PendingOperationTracker | null,
    };
    const originalApi = window.vjEngine;

    window.vjEngine = {
      startEventModeRun,
    } as unknown as NonNullable<typeof window.vjEngine>;

    try {
      await startOperationsEventRun({
        addFeedback: vi.fn(),
        autopilotAiActive: true,
        autopilotAiClipCount: 1,
        autopilotBudgetExceeded: false,
        autopilotTargetClipCount: 1,
        autopilotThemes: ["club"],
        autopilotThemeReferenceIds: [],
        beatClockBpm: 128,
        buildCuratorRequest: () => ({}),
        eventMock: false,
        messages: de,
        pendingOperationTrackerRef,
        refreshLibrary: vi.fn(),
        reload,
        seconds: 8,
        setPendingAction: () => {
          if (pendingOperationTrackerRef.current) {
            pendingOperationTrackerRef.current.cancelled = true;
          }
        },
        shouldRunDiscovery: false,
        songContext: { enabled: false, summary: "" },
        style: "techno",
      });
    } finally {
      window.vjEngine = originalApi;
    }

    expect(startEventModeRun).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledOnce();
    expect(pendingOperationTrackerRef.current).toBeNull();
  });
});
