import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../i18n";
import { computeAutopilotPlan } from "../lib/autopilotPlan";
import { computeAutopilotSetProgress } from "../lib/autopilotSetProgress";
import { buildAutopilotSearchStyle } from "../lib/autopilotTheme";
import type { BeatClockState } from "../lib/beatClock";
import type { MediaClip } from "../lib/player";
import {
  buildAiTrackContext,
  EMPTY_AI_SONG_CONTEXT,
} from "../lib/aiSongContext";
import {
  paidAiBudgetExceeded,
  summarizeAiVideoBudget,
} from "../lib/aiVideoBudget";
import { autopilotPresetIdsForTheme } from "../lib/eventPresetSelection";
import { buildSetAutopilotCuratorRequest } from "../lib/setAutopilotCuratorRequest";
import { AutopilotTabPanel } from "./AutopilotTabPanel";
import { OperationFeedbackList } from "./OperationFeedback";
import { OperationsAiTabSlot } from "./OperationsAiTabSlot";
import { OperationsActivityPanel } from "./OperationsActivityPanel";
import { OperationsUploadPanel } from "./OperationsUploadPanel";
import {
  errorText,
  feedbackForAiJob,
  feedbackForCuratorRun,
  feedbackForEventRun,
  formatText,
  nextFeedbackItems,
  type OperationFeedback,
} from "./operationFeedbackLogic";
import {
  buildPendingOperationActivityItem,
  buildOperationActivityItems,
  isActiveCuratorRun,
  isActiveEventRun,
  isActiveManualAiJob,
  isActiveOperation,
  isActiveTrackPregenerationRun,
  isPendingOperationActivityItem,
  type OperationActivityItem,
} from "./operationActivity";
import {
  cancelStatusFromResult,
  cancelUploadActivityItem,
  collectCancellationIds,
  createPendingOperationTracker,
  mergeUploadSessions,
  operationCancelRoute,
  type PendingOperationTracker,
} from "./operationRuntimeHelpers";
import {
  DEFAULT_AUTOPILOT_REJECT_TERMS,
  DISCOVERY_PROVIDER_IDS,
  parseTerms,
} from "./operationConstants";
import { boundedOperationHistory } from "./operationHistory";
import { type OperationsTabId } from "./operationTabs";
import { OperationsRunway } from "./OperationsRunway";
import { shouldStartAutopilotDiscovery } from "./autopilotRunLogic";
import {
  buildAiPrompt,
  type AiCameraId,
  type AiLightingId,
  type AiStyleId,
} from "./aiPromptSettings";
import { useAiReferenceImages } from "./useAiReferenceImages";
import { useOperationsPolling } from "./useOperationsPolling";
import { useUploadOperations } from "./useUploadOperations";
import { startOperationsEventRun } from "./operationsEventRunAction";
import { defaultRemoteAutopilotProviderIds } from "./remoteAutopilotSources";

type OperationsPanelProps = {
  beatClockState: BeatClockState;
  libraryClips: MediaClip[];
  maxClipLoops?: number;
  messages: Messages;
  playlistClips: MediaClip[];
  refreshLibrary: () => void;
};

type OperationActionId = "discovery" | "ai" | "aiMock" | "event";

export function OperationsPanel({
  beatClockState,
  libraryClips,
  maxClipLoops,
  messages,
  playlistClips,
  refreshLibrary,
}: OperationsPanelProps) {
  const [providers, setProviders] = useState<ProviderOpsStatus[]>([]);
  const [curatorRuns, setCuratorRuns] = useState<CuratorRunStatus[]>([]);
  const [aiJobs, setAiJobs] = useState<AiVideoJobStatus[]>([]);
  const [eventRuns, setEventRuns] = useState<EventModeRunStatus[]>([]);
  const [trackPregenerationRuns, setTrackPregenerationRuns] = useState<
    TrackPregenerationRunStatus[]
  >([]);
  const [uploadSessions, setUploadSessions] = useState<UploadSessionStatus[]>(
    [],
  );
  const [activeTab, setActiveTab] = useState<OperationsTabId>("autopilot");
  const [prompt, setPrompt] = useState(messages.operations.aiDefaultPrompt);
  const [aiStyle, setAiStyle] = useState<AiStyleId>("photoreal");
  const [aiLighting, setAiLighting] = useState<AiLightingId>("club");
  const [aiCamera, setAiCamera] = useState<AiCameraId>("handheld");
  const [includeLiveContext, setIncludeLiveContext] = useState(true);
  const [songContext, setSongContext] = useState(EMPTY_AI_SONG_CONTEXT);
  const [seconds, setSeconds] = useState(8);
  const [playNext, setPlayNext] = useState(true);
  const [eventMock, setEventMock] = useState(false);
  const [autopilotAiEnabled, setAutopilotAiEnabled] = useState(true);
  const [autopilotRuntimeMinutes, setAutopilotRuntimeMinutes] = useState(120);
  const [autopilotBudgetUsd, setAutopilotBudgetUsd] = useState(10);
  const [autopilotThemes, setAutopilotThemes] = useState([
    messages.operations.aiDefaultPrompt,
  ]);
  const [autopilotThemeReferenceIds, setAutopilotThemeReferenceIds] = useState<
    string[][]
  >([[]]);
  const [selectedProviderIds, setSelectedProviderIds] = useState(["youtube"]);
  const [pendingAction, setPendingAction] = useState<OperationActionId | null>(
    null,
  );
  const [cancellingOperationId, setCancellingOperationId] = useState("");
  const [cancellingAllOperations, setCancellingAllOperations] = useState(false);
  const [feedbackItems, setFeedbackItems] = useState<OperationFeedback[]>([]);
  const observedStatusRef = useRef<Map<string, string>>(new Map());
  const feedbackSeededRef = useRef(false);
  const initializedProvidersRef = useRef(false);
  const pendingOperationTrackerRef = useRef<PendingOperationTracker | null>(
    null,
  );
  const [style, setStyle] = useState("open+real-video");
  const [minDuration, setMinDuration] = useState(45);
  const [maxDuration, setMaxDuration] = useState(420);
  const [quality, setQuality] = useState(0.35);
  const [rejectTerms, setRejectTerms] = useState(
    DEFAULT_AUTOPILOT_REJECT_TERMS,
  );
  const latestRun = curatorRuns[0] ?? null;
  const latestAiJob = aiJobs[0] ?? null;
  const latestEventRun = eventRuns[0] ?? null;
  const discoveryRunning =
    pendingAction === "discovery" || curatorRuns.some(isActiveCuratorRun);
  const aiRunning =
    pendingAction === "ai" ||
    pendingAction === "aiMock" ||
    aiJobs.some(isActiveManualAiJob);
  const eventRunning =
    pendingAction === "event" ||
    eventRuns.some(isActiveEventRun) ||
    trackPregenerationRuns.some(isActiveTrackPregenerationRun);
  const autopilotRunning = discoveryRunning || eventRunning;
  const discoveryProviders = useMemo(
    () =>
      providers.filter((provider) => DISCOVERY_PROVIDER_IDS.has(provider.id)),
    [providers],
  );
  const selectedDiscoveryProviders = useMemo(
    () =>
      selectedProviderIds.filter((providerId) =>
        discoveryProviders.some(
          (provider) => provider.id === providerId && provider.configured,
        ),
      ),
    [discoveryProviders, selectedProviderIds],
  );
  const aiProviderConfigured = Boolean(
    providers.find((provider) => provider.id === "ai-google")?.configured,
  );
  const aiBudgetSummary = useMemo(
    () => summarizeAiVideoBudget(aiJobs),
    [aiJobs],
  );
  const autopilotAiActive =
    autopilotAiEnabled &&
    aiProviderConfigured &&
    !aiBudgetSummary.providerBlocked;
  const autopilotPlan = useMemo(
    () =>
      computeAutopilotPlan({
        maxDurationSeconds: maxDuration,
        minDurationSeconds: minDuration,
        runtimeMinutes: autopilotRuntimeMinutes,
      }),
    [autopilotRuntimeMinutes, maxDuration, minDuration],
  );
  const autopilotAiClipCount = autopilotAiActive
    ? Math.min(6, Math.max(1, Math.ceil(autopilotPlan.targetCount / 8)))
    : 0;
  const autopilotAiCost =
    autopilotAiActive && !eventMock ? autopilotAiClipCount * seconds * 0.1 : 0;
  const autopilotSearchPreview = useMemo(
    () => buildAutopilotSearchStyle(style, autopilotThemes, songContext),
    [autopilotThemes, songContext, style],
  );
  const autopilotEventPresetIds = useMemo(
    () => autopilotPresetIdsForTheme(style, autopilotThemes, songContext),
    [autopilotThemes, songContext, style],
  );
  const aiPromptPreview = useMemo(
    () =>
      buildAiPrompt({
        basePrompt: prompt,
        beatClockState,
        camera: aiCamera,
        includeLiveContext,
        lighting: aiLighting,
        songContext,
        style: aiStyle,
      }),
    [
      aiCamera,
      aiLighting,
      aiStyle,
      beatClockState,
      includeLiveContext,
      prompt,
      songContext,
    ],
  );
  const autopilotBudgetExceeded =
    autopilotAiActive &&
    !eventMock &&
    paidAiBudgetExceeded({
      budget: aiBudgetSummary,
      estimatedCostUsd: autopilotAiCost,
      runBudgetUsd: autopilotBudgetUsd,
    });
  const autopilotSourceCount =
    selectedDiscoveryProviders.length + (autopilotAiActive ? 1 : 0);
  const shouldRunDiscovery = shouldStartAutopilotDiscovery(
    selectedDiscoveryProviders,
  );
  const autopilotTargetClipCount =
    (shouldRunDiscovery ? autopilotPlan.targetCount : 0) + autopilotAiClipCount;
  const autopilotSetProgress = useMemo(
    () =>
      computeAutopilotSetProgress({
        libraryClips,
        maxClipLoops,
        playlistClips,
        targetCount: autopilotTargetClipCount,
        targetDurationMinutes: autopilotRuntimeMinutes,
      }),
    [
      autopilotRuntimeMinutes,
      autopilotTargetClipCount,
      libraryClips,
      maxClipLoops,
      playlistClips,
    ],
  );
  const addFeedback = useCallback(
    (feedback: Omit<OperationFeedback, "id">) => {
      setFeedbackItems((current) =>
        nextFeedbackItems(messages, current, feedback),
      );
    },
    [messages],
  );

  const dismissFeedback = useCallback((id: string) => {
    setFeedbackItems((current) => current.filter((item) => item.id !== id));
  }, []);
  const {
    loadReferenceImages,
    referenceImageBaseUrl,
    referenceImages,
    referenceImageToken,
    uploadReferenceForTheme,
    uploadingReferenceIndex,
  } = useAiReferenceImages({
    messages,
    onFeedback: addFeedback,
  });
  const uploadOperations = useUploadOperations({
    messages,
    onFeedback: addFeedback,
    onLibraryReady: refreshLibrary,
  });
  const activityItems = useMemo(
    () =>
      buildOperationActivityItems({
        aiJobs,
        curatorRuns,
        eventRuns,
        messages,
        trackPregenerationRuns,
        uploadSessions: mergeUploadSessions(
          uploadSessions,
          uploadOperations.uploadSession,
        ),
      }),
    [
      aiJobs,
      curatorRuns,
      eventRuns,
      messages,
      trackPregenerationRuns,
      uploadOperations.uploadSession,
      uploadSessions,
    ],
  );
  const activeOperationItems = useMemo(() => {
    const activeItems = activityItems.filter(isActiveOperation);

    if (!pendingAction) {
      return activeItems;
    }

    return [
      buildPendingOperationActivityItem(pendingAction, messages),
      ...activeItems,
    ];
  }, [activityItems, messages, pendingAction]);
  const recentOperationItems = useMemo(
    () => activityItems.filter((item) => !isActiveOperation(item)).slice(0, 4),
    [activityItems],
  );

  const reload = useCallback(async () => {
    if (!window.vjEngine) {
      return;
    }

    const [
      nextProviders,
      nextRuns,
      nextAiJobs,
      nextEventRuns,
      nextTrackPregenerationRuns,
      nextUploads,
    ] = await Promise.all([
      window.vjEngine.getProviderOpsStatus(),
      window.vjEngine.listCuratorRuns(),
      window.vjEngine.listAiVideoJobs(),
      window.vjEngine.listEventModeRuns(),
      window.vjEngine.listTrackPregenerationRuns(),
      window.vjEngine.listUploadSessions(),
      loadReferenceImages(),
    ]);
    setProviders(nextProviders);
    setCuratorRuns(boundedOperationHistory(nextRuns, isActiveCuratorRun));
    setAiJobs(
      boundedOperationHistory(
        nextAiJobs,
        (job) => job.status === "queued" || job.status === "running",
      ),
    );
    setEventRuns(boundedOperationHistory(nextEventRuns, isActiveEventRun));
    setTrackPregenerationRuns(
      boundedOperationHistory(
        nextTrackPregenerationRuns,
        isActiveTrackPregenerationRun,
      ),
    );
    setUploadSessions(nextUploads);
    if (!initializedProvidersRef.current) {
      const providerIds = defaultRemoteAutopilotProviderIds(
        [...DISCOVERY_PROVIDER_IDS],
        nextProviders,
      );

      if (providerIds.length) {
        setSelectedProviderIds(providerIds);
      }

      initializedProvidersRef.current = true;
    }
  }, [loadReferenceImages]);

  useOperationsPolling({
    aiJobs,
    eventRuns,
    refreshLibrary,
    reload,
  });

  useEffect(() => {
    const entries = [
      ...curatorRuns.map((run) => ({
        key: `curator:${run.id}`,
        status: run.status,
        feedback: feedbackForCuratorRun(messages, run),
      })),
      ...aiJobs.map((job) => ({
        key: `ai:${job.id}`,
        status: job.status,
        feedback: feedbackForAiJob(messages, job),
      })),
      ...eventRuns.map((run) => ({
        key: `event:${run.id}`,
        status: run.status,
        feedback: feedbackForEventRun(messages, run),
      })),
    ];
    const visibleKeys = new Set(entries.map((entry) => entry.key));

    for (const key of observedStatusRef.current.keys()) {
      if (!visibleKeys.has(key)) {
        observedStatusRef.current.delete(key);
      }
    }

    if (!feedbackSeededRef.current) {
      for (const entry of entries) {
        observedStatusRef.current.set(entry.key, entry.status);
      }
      feedbackSeededRef.current = true;
      return;
    }

    for (const entry of entries) {
      const previousStatus = observedStatusRef.current.get(entry.key);

      if (previousStatus && previousStatus !== entry.status && entry.feedback) {
        addFeedback(entry.feedback);
      }

      observedStatusRef.current.set(entry.key, entry.status);
    }
  }, [addFeedback, aiJobs, curatorRuns, eventRuns, messages]);

  const buildCuratorRequest = useCallback(
    () =>
      buildSetAutopilotCuratorRequest({
        aiActive: autopilotAiActive,
        aiBudgetBaselineUsd: aiBudgetSummary.committedOrReservedUsd,
        aiBudgetUsd: autopilotBudgetUsd,
        aiConfirmedCost: true,
        aiMock: eventMock,
        aiPresetIds: autopilotEventPresetIds,
        aiSeconds: seconds,
        bpm: beatClockState.bpm,
        maxDownloads: autopilotPlan.maxDownloads,
        maxDurationSeconds: maxDuration,
        minDurationSeconds: minDuration,
        minQualityScore: quality,
        providers: selectedDiscoveryProviders,
        rejectTags: parseTerms(rejectTerms),
        runtimeMinutes: autopilotRuntimeMinutes,
        searchStyle: autopilotSearchPreview,
        songContext,
        style,
        targetCount: autopilotPlan.targetCount,
        themes: autopilotThemes,
        themeReferenceIds: autopilotThemeReferenceIds,
      }),
    [
      aiBudgetSummary.committedOrReservedUsd,
      autopilotAiActive,
      autopilotBudgetUsd,
      autopilotEventPresetIds,
      autopilotPlan.maxDownloads,
      autopilotPlan.targetCount,
      autopilotRuntimeMinutes,
      autopilotSearchPreview,
      autopilotThemeReferenceIds,
      autopilotThemes,
      beatClockState.bpm,
      eventMock,
      maxDuration,
      minDuration,
      quality,
      rejectTerms,
      seconds,
      selectedDiscoveryProviders,
      songContext,
      style,
    ],
  );

  const toggleProvider = useCallback((providerId: string, checked: boolean) => {
    setSelectedProviderIds((current) => {
      const next = new Set(current);

      if (checked) {
        next.add(providerId);
      } else {
        next.delete(providerId);
      }
      return [...next];
    });
  }, []);
  const updateMinDuration = useCallback((value: number) => {
    const nextValue = Math.round(value);
    setMinDuration(nextValue);
    setMaxDuration((current) => Math.max(current, nextValue));
  }, []);
  const updateMaxDuration = useCallback((value: number) => {
    const nextValue = Math.round(value);
    setMaxDuration(nextValue);
    setMinDuration((current) => Math.min(current, nextValue));
  }, []);
  const addAutopilotTheme = useCallback(() => {
    setAutopilotThemes((current) => [...current, ""]);
    setAutopilotThemeReferenceIds((current) => [...current, []]);
  }, []);
  const updateAutopilotTheme = useCallback((index: number, value: string) => {
    setAutopilotThemes((current) =>
      current.map((theme, themeIndex) =>
        themeIndex === index ? value : theme,
      ),
    );
  }, []);
  const removeAutopilotTheme = useCallback((index: number) => {
    setAutopilotThemes((current) =>
      current.length <= 1
        ? current
        : current.filter((_, themeIndex) => themeIndex !== index),
    );
    setAutopilotThemeReferenceIds((current) =>
      current.length <= 1
        ? current
        : current.filter((_, themeIndex) => themeIndex !== index),
    );
  }, []);
  const uploadAutopilotThemeReference = useCallback(
    (file: File | null | undefined, index: number) => {
      void uploadReferenceForTheme(file, index, (imageId) => {
        setAutopilotThemeReferenceIds((current) =>
          current.map((ids, themeIndex) =>
            themeIndex === index
              ? [imageId, ...ids.filter((id) => id !== imageId)].slice(0, 3)
              : ids,
          ),
        );
      });
    },
    [uploadReferenceForTheme],
  );
  const startAiJob = useCallback(
    async (mock: boolean) => {
      if (!window.vjEngine) {
        return;
      }
      const tracker = createPendingOperationTracker();
      pendingOperationTrackerRef.current = tracker;
      setPendingAction(mock ? "aiMock" : "ai");
      addFeedback({
        tone: "info",
        title: mock
          ? messages.operations.feedback.aiMockStarted
          : messages.operations.feedback.aiStarted,
        detail: formatText(
          mock
            ? messages.operations.feedback.aiStartedFreeDetail
            : messages.operations.feedback.aiStartedDetail,
          {
            seconds,
            cost: (seconds * 0.1).toFixed(2),
          },
        ),
      });
      try {
        const job = await window.vjEngine.startAiVideoJob({
          prompt: buildAiPrompt({
            basePrompt: prompt,
            beatClockState,
            camera: aiCamera,
            includeLiveContext,
            lighting: aiLighting,
            songContext,
            style: aiStyle,
          }),
          seconds,
          playNext,
          mock,
          confirmedCost: true,
          trackContext: buildAiTrackContext({
            bpm: beatClockState.bpm,
            genre: style,
            songContext,
          }),
        });
        tracker.aiJobIds.add(job.id);

        if (tracker.cancelled) {
          await window.vjEngine.cancelAiVideoJob(job.id);
          await reload();
          return;
        }

        const feedback = feedbackForAiJob(messages, job);

        if (feedback) {
          addFeedback(feedback);
        }

        if (job.status === "completed" && job.assetId) {
          refreshLibrary();
        }

        await reload();
      } catch (error) {
        addFeedback({
          tone: "error",
          title: messages.operations.feedback.aiFailed,
          detail: errorText(error),
        });
      } finally {
        if (pendingOperationTrackerRef.current === tracker) {
          pendingOperationTrackerRef.current = null;
        }

        setPendingAction(null);
      }
    },
    [
      addFeedback,
      aiCamera,
      aiLighting,
      aiStyle,
      beatClockState,
      includeLiveContext,
      messages,
      playNext,
      prompt,
      refreshLibrary,
      reload,
      seconds,
      songContext,
      style,
    ],
  );

  const cancelOperationItem = useCallback(
    async (item: OperationActivityItem) => {
      if (!window.vjEngine || !isActiveOperation(item)) {
        return;
      }

      setCancellingOperationId(item.id);
      setPendingAction(null);

      try {
        let result: unknown;
        const route = operationCancelRoute(item);
        if (route === "upload") {
          result = await cancelUploadActivityItem(window.vjEngine, item);
        } else if (route === "ai-video") {
          result = await window.vjEngine.cancelAiVideoJob(item.id);
        } else if (route === "track-pregeneration") {
          result = await window.vjEngine.cancelTrackPregenerationRun(item.id);
        } else if (route === "curator") {
          result = await window.vjEngine.cancelCuratorRun(item.id);
        } else {
          result = await window.vjEngine.cancelEventModeRun(item.id);
        }

        const cancelled = cancelStatusFromResult(result) === "cancelled";

        addFeedback({
          tone: "info",
          title: cancelled
            ? messages.operations.feedback.cancelled
            : messages.operations.feedback.cancelAlreadyFinished,
          detail: cancelled
            ? formatText(messages.operations.feedback.cancelledDetail, {
                count: 1,
              })
            : messages.operations.feedback.cancelAlreadyFinishedDetail,
        });
        refreshLibrary();
        await reload();
      } catch (error) {
        addFeedback({
          tone: "error",
          title: messages.operations.feedback.cancelFailed,
          detail: errorText(error),
        });
      } finally {
        setCancellingOperationId("");
      }
    },
    [addFeedback, messages, refreshLibrary, reload],
  );

  const cancelRunningOperations = useCallback(async () => {
    if (!window.vjEngine) {
      return;
    }

    const api = window.vjEngine;
    const tracker = pendingOperationTrackerRef.current;

    if (tracker) {
      tracker.cancelled = true;
    }

    const cancelIds = collectCancellationIds({
      aiJobs,
      curatorRuns,
      eventRuns,
      trackPregenerationRuns,
      tracker,
    });
    const cancellations: Array<Promise<unknown>> = [
      ...[...cancelIds.curatorRunIds].map((id) => api.cancelCuratorRun(id)),
      ...[...cancelIds.aiJobIds].map((id) => api.cancelAiVideoJob(id)),
      ...[...cancelIds.eventRunIds].map((id) => api.cancelEventModeRun(id)),
      ...[...cancelIds.trackPregenerationRunIds].map((id) =>
        api.cancelTrackPregenerationRun(id),
      ),
      ...activityItems
        .filter((item) => item.kind === "upload" && isActiveOperation(item))
        .map((item) => cancelUploadActivityItem(api, item)),
    ];

    if (!cancellations.length) {
      if (pendingAction || tracker) {
        setPendingAction(null);
        setCancellingOperationId("");
        setCancellingAllOperations(false);
        addFeedback({
          tone: "info",
          title: messages.operations.feedback.cancelRequested,
          detail: messages.operations.feedback.cancelRequestedDetail,
        });
        await reload();
      }

      return;
    }

    setPendingAction(null);
    setCancellingAllOperations(true);

    try {
      const results = await Promise.allSettled(cancellations);
      const cancelledCount = results.filter(
        (result) =>
          result.status === "fulfilled" &&
          cancelStatusFromResult(result.value) === "cancelled",
      ).length;

      addFeedback({
        tone: "info",
        title: cancelledCount
          ? messages.operations.feedback.cancelled
          : messages.operations.feedback.cancelAlreadyFinished,
        detail: cancelledCount
          ? formatText(messages.operations.feedback.cancelledDetail, {
              count: cancelledCount,
            })
          : messages.operations.feedback.cancelAlreadyFinishedDetail,
      });
      refreshLibrary();
      await reload();
    } finally {
      setCancellingAllOperations(false);
      setCancellingOperationId("");
    }
  }, [
    addFeedback,
    aiJobs,
    activityItems,
    curatorRuns,
    eventRuns,
    messages,
    pendingAction,
    refreshLibrary,
    reload,
    trackPregenerationRuns,
  ]);

  const startEventRun = useCallback(async () => {
    await startOperationsEventRun({
      addFeedback,
      autopilotAiActive,
      autopilotAiClipCount,
      autopilotBudgetExceeded,
      autopilotTargetClipCount,
      autopilotThemes,
      autopilotThemeReferenceIds,
      beatClockBpm: beatClockState.bpm,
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
    });
  }, [
    addFeedback,
    autopilotAiActive,
    autopilotAiClipCount,
    autopilotBudgetExceeded,
    autopilotTargetClipCount,
    autopilotThemes,
    autopilotThemeReferenceIds,
    beatClockState.bpm,
    buildCuratorRequest,
    eventMock,
    messages,
    refreshLibrary,
    reload,
    seconds,
    shouldRunDiscovery,
    songContext,
    style,
  ]);

  return (
    <section className="operations-panel" aria-labelledby="operations-heading">
      <div className="panel-heading">
        <div>
          <h2 id="operations-heading">{messages.operations.title}</h2>
          <p>{messages.operations.subtitle}</p>
        </div>
        <button
          className="panel-icon-button"
          type="button"
          onClick={() => void reload()}
          title={messages.queue.refresh}
          aria-label={messages.queue.refresh}
        >
          <RefreshCw size={16} />
        </button>
      </div>

      <OperationFeedbackList
        feedbackItems={feedbackItems}
        messages={messages}
        onDismiss={dismissFeedback}
      />

      <OperationsActivityPanel
        cancellingAll={cancellingAllOperations}
        cancellingId={cancellingOperationId}
        items={activeOperationItems}
        messages={messages}
        recentItems={recentOperationItems}
        onCancel={(item) =>
          void (isPendingOperationActivityItem(item)
            ? cancelRunningOperations()
            : cancelOperationItem(item))
        }
        onCancelAll={() => void cancelRunningOperations()}
      />

      <OperationsRunway
        activeTab={activeTab}
        aiRunning={aiRunning}
        activeSourceCount={autopilotSourceCount}
        autopilotClipCount={autopilotTargetClipCount}
        discoveryRunning={discoveryRunning}
        eventRunning={eventRunning}
        latestAiJob={latestAiJob}
        latestEventRun={latestEventRun}
        latestRun={latestRun}
        messages={messages}
        uploadSession={uploadOperations.uploadSession}
        cancelling={cancellingAllOperations}
        onCancelAi={() => void cancelRunningOperations()}
        onCancelAutopilot={() => void cancelRunningOperations()}
        onChange={setActiveTab}
      />

      <div className="operations-tab-panel">
        {activeTab === "autopilot" ? (
          <AutopilotTabPanel
            activeSourceCount={autopilotSourceCount}
            aiConfigured={aiProviderConfigured}
            aiEnabled={autopilotAiEnabled}
            aiClipCount={autopilotAiClipCount}
            aiBudget={aiBudgetSummary}
            budgetExceeded={autopilotBudgetExceeded}
            budgetUsd={autopilotBudgetUsd}
            cancelling={cancellingAllOperations}
            discoveryProviders={discoveryProviders}
            eventMock={eventMock}
            eventPresetIds={autopilotEventPresetIds}
            latestEventRun={latestEventRun}
            latestRun={latestRun}
            maxDuration={maxDuration}
            messages={messages}
            minDuration={minDuration}
            plan={autopilotPlan}
            quality={quality}
            rejectTerms={rejectTerms}
            referenceImageBaseUrl={referenceImageBaseUrl}
            referenceImages={referenceImages}
            referenceImageToken={referenceImageToken}
            running={autopilotRunning}
            runtimeMinutes={autopilotRuntimeMinutes}
            selectedProviderIds={selectedProviderIds}
            setProgress={autopilotSetProgress}
            searchPreview={autopilotSearchPreview}
            style={style}
            songContext={songContext}
            themes={autopilotThemes}
            themeReferenceIds={autopilotThemeReferenceIds}
            totalAiCost={autopilotAiCost}
            uploadingReferenceIndex={uploadingReferenceIndex}
            onAddTheme={addAutopilotTheme}
            onAiEnabledChange={setAutopilotAiEnabled}
            onBudgetUsdChange={setAutopilotBudgetUsd}
            onCancel={() => void cancelRunningOperations()}
            onEventMockChange={setEventMock}
            onMaxDurationChange={updateMaxDuration}
            onMinDurationChange={updateMinDuration}
            onProviderToggle={toggleProvider}
            onQualityChange={setQuality}
            onRejectTermsChange={setRejectTerms}
            onRemoveTheme={removeAutopilotTheme}
            onRuntimeMinutesChange={setAutopilotRuntimeMinutes}
            onStart={() => void startEventRun()}
            onStyleChange={setStyle}
            onSongContextChange={setSongContext}
            onThemeChange={updateAutopilotTheme}
            onUploadThemeReference={uploadAutopilotThemeReference}
          />
        ) : null}

        {activeTab === "upload" ? (
          <OperationsUploadPanel
            messages={messages}
            operations={uploadOperations}
          />
        ) : null}

        <OperationsAiTabSlot
          active={activeTab === "ai"}
          aiCamera={aiCamera}
          aiLighting={aiLighting}
          aiStyle={aiStyle}
          cancelling={cancellingAllOperations}
          includeLiveContext={includeLiveContext}
          latestAiJob={latestAiJob}
          messages={messages}
          mockPending={pendingAction === "aiMock"}
          playNext={playNext}
          prompt={prompt}
          promptPreview={aiPromptPreview}
          realPending={pendingAction === "ai"}
          running={aiRunning}
          seconds={seconds}
          songContext={songContext}
          onAiCameraChange={setAiCamera}
          onAiLightingChange={setAiLighting}
          onAiStyleChange={setAiStyle}
          onCancel={() => void cancelRunningOperations()}
          onIncludeLiveContextChange={setIncludeLiveContext}
          onPlayNextChange={setPlayNext}
          onPromptChange={setPrompt}
          onSecondsChange={setSeconds}
          onSongContextChange={setSongContext}
          onStart={(mock) => void startAiJob(mock)}
        />
      </div>
    </section>
  );
}
