import type { MutableRefObject } from "react";
import type { Messages } from "../i18n";
import { buildAiTrackContext, type AiSongContext } from "../lib/aiSongContext";
import {
  buildAutopilotAiNoteRequests,
  buildAutopilotNote,
} from "../lib/autopilotTheme";
import { autopilotPresetIdsForTheme } from "../lib/eventPresetSelection";
import {
  errorText,
  feedbackForCuratorRun,
  feedbackForEventRun,
  formatText,
  type OperationFeedback,
} from "./operationFeedbackLogic";
import {
  createPendingOperationTracker,
  type PendingOperationTracker,
} from "./operationRuntimeHelpers";

export const DEFAULT_AUTOPILOT_PRESETS: EventModePresetId[] = [
  "open",
  "party",
  "ambient",
];

export async function startOperationsEventRun({
  addFeedback,
  autopilotAiActive,
  autopilotAiClipCount,
  autopilotBudgetExceeded,
  autopilotTargetClipCount,
  autopilotThemes,
  autopilotThemeReferenceIds,
  beatClockBpm,
  buildCuratorRequest,
  eventMock,
  messages,
  pendingOperationTrackerRef,
  refreshLibrary,
  reload,
  seconds,
  setPendingAction,
  shouldRunDiscovery,
  songContext,
  style,
}: {
  addFeedback: (feedback: Omit<OperationFeedback, "id">) => void;
  autopilotAiActive: boolean;
  autopilotAiClipCount: number;
  autopilotBudgetExceeded: boolean;
  autopilotTargetClipCount: number;
  autopilotThemes: string[];
  autopilotThemeReferenceIds: string[][];
  beatClockBpm: number | null;
  buildCuratorRequest: () => unknown;
  eventMock: boolean;
  messages: Messages;
  pendingOperationTrackerRef: MutableRefObject<PendingOperationTracker | null>;
  refreshLibrary: () => void;
  reload: () => Promise<void>;
  seconds: number;
  setPendingAction: (action: "event" | null) => void;
  shouldRunDiscovery: boolean;
  songContext: AiSongContext;
  style: string;
}): Promise<void> {
  const eventPresetIds = autopilotPresetIdsForTheme(
    style,
    autopilotThemes,
    songContext,
  );

  if (
    !window.vjEngine ||
    (!shouldRunDiscovery && !autopilotAiActive) ||
    autopilotBudgetExceeded ||
    (autopilotAiActive && !eventPresetIds.length)
  ) {
    return;
  }

  const tracker = createPendingOperationTracker();
  pendingOperationTrackerRef.current = tracker;
  setPendingAction("event");
  addFeedback({
    tone: "info",
    title: messages.operations.feedback.eventStarted,
    detail: formatText(messages.operations.feedback.eventStartedDetail, {
      count: autopilotTargetClipCount,
    }),
  });

  try {
    const discoveryRun = shouldRunDiscovery
      ? await window.vjEngine.startCuratorRun(buildCuratorRequest())
      : null;

    if (discoveryRun) {
      tracker.curatorRunIds.add(discoveryRun.id);
    }

    if (tracker.cancelled && discoveryRun) {
      await window.vjEngine.cancelCuratorRun(discoveryRun.id);
      await reload();
      return;
    }

    const discoveryFeedback = discoveryRun
      ? feedbackForCuratorRun(messages, discoveryRun)
      : null;

    if (discoveryFeedback) {
      addFeedback(discoveryFeedback);
    }

    if (tracker.cancelled) {
      if (discoveryRun?.status === "running") {
        await window.vjEngine.cancelCuratorRun(discoveryRun.id);
      }

      await reload();
      return;
    }

    if (!autopilotAiActive) {
      if (discoveryRun?.status === "completed") {
        refreshLibrary();
      }

      await reload();
      return;
    }

    const run = await window.vjEngine.startEventModeRun({
      presetIds: eventPresetIds,
      targetCount: autopilotAiClipCount,
      seconds,
      mock: eventMock,
      confirmedCost: true,
      referenceImageConsentConfirmed: autopilotThemeReferenceIds.some(
        (ids) => ids.length > 0,
      ),
      note: buildAutopilotNote(style, autopilotThemes, ""),
      notes: buildAutopilotAiNoteRequests(
        style,
        autopilotThemes,
        autopilotThemeReferenceIds,
      ),
      trackContext: buildAiTrackContext({
        genre: style,
        bpm: beatClockBpm,
        songContext,
      }),
    });
    tracker.eventRunIds.add(run.id);

    if (tracker.cancelled) {
      await window.vjEngine.cancelEventModeRun(run.id);
      await reload();
      return;
    }

    const feedback = feedbackForEventRun(messages, run);

    if (feedback) {
      addFeedback(feedback);
    }

    if (discoveryRun?.status === "completed" || run.status === "completed") {
      refreshLibrary();
    }

    await reload();
  } catch (error) {
    addFeedback({
      tone: "error",
      title: messages.operations.feedback.eventFailed,
      detail: errorText(error),
    });
  } finally {
    if (pendingOperationTrackerRef.current === tracker) {
      pendingOperationTrackerRef.current = null;
    }

    setPendingAction(null);
  }
}
