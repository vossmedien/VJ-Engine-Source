import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Messages } from "../i18n";
import type { BeatClockState } from "../lib/beatClock";
import { computeAutopilotPlan } from "../lib/autopilotPlan";
import { computeAutopilotSetProgress } from "../lib/autopilotSetProgress";
import {
  buildAutopilotAiNoteRequests,
  buildAutopilotNote,
  buildAutopilotSearchStyle,
  MAX_AUTOPILOT_THEMES,
} from "../lib/autopilotTheme";
import {
  buildAiTrackContext,
  EMPTY_AI_SONG_CONTEXT,
  type AiSongContext,
} from "../lib/aiSongContext";
import { paidAiBudgetExceeded } from "../lib/aiVideoBudget";
import { autopilotPresetIdsForTheme } from "../lib/eventPresetSelection";
import type { MediaClip } from "../lib/player";
import { buildSetAutopilotCuratorRequest } from "../lib/setAutopilotCuratorRequest";
import { AutopilotFlowPlan } from "./AutopilotFlowPlan";
import { buildAutopilotReadiness } from "./autopilotReadiness";
import { AutopilotSetProgress } from "./AutopilotSetProgress";
import { AiBudgetSummaryCard } from "./AiBudgetSummaryCard";
import { buildAutopilotCostMetric } from "./autopilotCostMetric";
import { RemoteAutopilotStartPanel } from "./RemoteAutopilotStartPanel";
import type { PendingOperationAction } from "./operationActivity";
import {
  DEFAULT_AUTOPILOT_REJECT_TERMS,
  parseTerms,
} from "./operationConstants";
import { shouldStartAutopilotDiscovery } from "./autopilotRunLogic";
import { PromptPreview } from "./PromptPreview";
import {
  cancelTrackedRemoteAutopilot,
  createPendingRemoteAutopilot,
  isAbortError,
  type PendingRemoteAutopilot,
  postRemoteRun,
} from "./remoteAutopilotRequests";
import { SongContextFields } from "./SongContextFields";
import { songContextPreviewItems } from "./songContextPreview";
import {
  buildRemoteAutopilotSourceSummary,
  defaultRemoteAutopilotProviderIds,
} from "./remoteAutopilotSources";
import { RemoteAutopilotThemeList } from "./RemoteAutopilotThemeList";
import {
  type AiReferenceImagesPayload,
  referenceImageUploadUrl,
} from "./remoteAiReferenceImages";

type RemoteAutopilotPanelProps = {
  beatClockState: BeatClockState | null;
  libraryClips: MediaClip[];
  messages: Messages;
  playlistClips: MediaClip[];
  token: string;
  onPendingActionChange?: (action: PendingOperationAction | null) => void;
};

const DISCOVERY_PROVIDER_ORDER = [
  "youtube",
  "pexels",
  "pixabay",
  "local-folder",
];
export function RemoteAutopilotPanel({
  beatClockState,
  libraryClips,
  messages,
  onPendingActionChange,
  playlistClips,
  token,
}: RemoteAutopilotPanelProps) {
  const [providers, setProviders] = useState<ProviderOpsStatus[]>([]);
  const [curatorRuns, setCuratorRuns] = useState<CuratorRunStatus[]>([]);
  const [eventRuns, setEventRuns] = useState<EventModeRunStatus[]>([]);
  const [budget, setBudget] = useState<AiVideoBudgetSummary | null>(null);
  const [selectedProviderIds, setSelectedProviderIds] = useState(["youtube"]);
  const [includeAi, setIncludeAi] = useState(true);
  const [eventMock, setEventMock] = useState(false);
  const [costConfirmed, setCostConfirmed] = useState(false);
  const [budgetUsd, setBudgetUsd] = useState(10);
  const [runtimeMinutes, setRuntimeMinutes] = useState(120);
  const [style, setStyle] = useState("open+real-video");
  const [themes, setThemes] = useState([messages.operations.aiDefaultPrompt]);
  const [themeReferenceIds, setThemeReferenceIds] = useState<string[][]>([[]]);
  const [referenceImages, setReferenceImages] = useState<
    AiReferenceImageStatus[]
  >([]);
  const [uploadingReferenceIndex, setUploadingReferenceIndex] = useState<
    number | null
  >(null);
  const [songContext, setSongContext] = useState<AiSongContext>(
    EMPTY_AI_SONG_CONTEXT,
  );
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const initializedProvidersRef = useRef(false);
  const pendingAutopilotRef = useRef<PendingRemoteAutopilot | null>(null);

  const discoveryProviders = useMemo(
    () =>
      DISCOVERY_PROVIDER_ORDER.map((providerId) =>
        providers.find((provider) => provider.id === providerId),
      ).filter((provider): provider is ProviderOpsStatus => Boolean(provider)),
    [providers],
  );
  const selectedConfiguredProviders = useMemo(
    () =>
      selectedProviderIds.filter((providerId) =>
        discoveryProviders.some(
          (provider) => provider.id === providerId && provider.configured,
        ),
      ),
    [discoveryProviders, selectedProviderIds],
  );
  const aiConfigured = Boolean(
    providers.find((provider) => provider.id === "ai-google")?.configured,
  );
  const aiBlocked = Boolean(
    includeAi && aiConfigured && budget?.providerBlocked,
  );
  const aiActive = includeAi && aiConfigured && !aiBlocked;
  const currentBpm = beatClockState?.bpm ?? undefined;
  const plan = useMemo(
    () =>
      computeAutopilotPlan({
        runtimeMinutes,
        minDurationSeconds: 45,
        maxDurationSeconds: 420,
      }),
    [runtimeMinutes],
  );
  const searchStyle = buildAutopilotSearchStyle(style, themes, songContext);
  const eventPresetIds = useMemo(
    () => autopilotPresetIdsForTheme(style, themes, songContext),
    [songContext, style, themes],
  );
  const aiClipCount = aiActive
    ? Math.min(6, Math.max(1, Math.ceil(plan.targetCount / 8)))
    : 0;
  const shouldRunDiscovery = shouldStartAutopilotDiscovery(
    selectedConfiguredProviders,
  );
  const discoveryClipCount = shouldRunDiscovery ? plan.targetCount : 0;
  const activeSourceCount =
    selectedConfiguredProviders.length + (aiActive ? 1 : 0);
  const sourceSummary = buildRemoteAutopilotSourceSummary({
    aiActive,
    discoveryProviders,
    messages,
    selectedProviderIds,
  });
  const plannedClipCount = discoveryClipCount + aiClipCount;
  const setProgress = useMemo(
    () =>
      computeAutopilotSetProgress({
        libraryClips,
        playlistClips,
        targetCount: plannedClipCount,
        targetDurationMinutes: runtimeMinutes,
      }),
    [libraryClips, plannedClipCount, playlistClips, runtimeMinutes],
  );
  const estimatedCost = aiActive && !eventMock ? aiClipCount * 8 * 0.1 : 0;
  const aiSummaryMetric = buildAutopilotCostMetric({
    budgetUsd,
    eventMock,
    messages,
    totalAiCost: estimatedCost,
  });
  const lastSummaryMetric = aiActive
    ? aiSummaryMetric
    : {
        label: messages.operations.autopilotActiveSources,
        value: String(activeSourceCount),
      };
  const summaryTargetCount =
    plannedClipCount > 0 ? plannedClipCount : plan.targetCount;
  const needsCostConfirmation = aiActive && !eventMock;
  const budgetExceeded =
    needsCostConfirmation &&
    paidAiBudgetExceeded({
      budget,
      estimatedCostUsd: estimatedCost,
      runBudgetUsd: budgetUsd,
    });
  const estimatedCostLabel =
    estimatedCost > 0
      ? `$${estimatedCost.toFixed(2)}`
      : messages.operations.autopilotNoAiCost;
  const providersLoaded = providers.length > 0;
  const running =
    busy ||
    curatorRuns.some((run) => run.status === "running") ||
    eventRuns.some(
      (run) => run.status === "queued" || run.status === "running",
    );
  const latestRun = eventRuns[0] ?? curatorRuns[0] ?? null;
  const displayStatus =
    notice === messages.operations.feedback.cancelled
      ? ("cancelled" as const)
      : latestRun?.status;
  const canStart =
    providersLoaded &&
    !running &&
    !budgetExceeded &&
    (!needsCostConfirmation || costConfirmed) &&
    (selectedConfiguredProviders.length > 0 || aiActive);
  const startBlockedMessage =
    providersLoaded && activeSourceCount <= 0
      ? messages.operations.autopilotStartBlocked
      : "";
  const readiness = buildAutopilotReadiness({
    activeSourceCount,
    budgetExceeded,
    costConfirmed,
    estimatedCostLabel,
    messages,
    needsCostConfirmation,
    plannedClipCount,
    providersLoaded,
    running,
  });

  const initializeProviderSelection = useCallback(
    (nextProviders: ProviderOpsStatus[]) => {
      if (initializedProvidersRef.current) {
        return;
      }

      const configuredIds = defaultRemoteAutopilotProviderIds(
        DISCOVERY_PROVIDER_ORDER,
        nextProviders,
      );

      if (configuredIds.length) {
        setSelectedProviderIds(configuredIds);
      }

      initializedProvidersRef.current = true;
    },
    [],
  );

  const loadState = useCallback(async () => {
    const [
      providersResponse,
      curatorResponse,
      eventResponse,
      aiJobsResponse,
      referenceResponse,
    ] = await Promise.all([
      fetch(`/api/providers/status?token=${encodeURIComponent(token)}`),
      fetch(`/api/curator/runs?token=${encodeURIComponent(token)}`),
      fetch(`/api/event-mode/runs?token=${encodeURIComponent(token)}`),
      fetch(`/api/ai-video/jobs?token=${encodeURIComponent(token)}`),
      fetch(
        `/api/ai-video/reference-images?token=${encodeURIComponent(token)}`,
      ),
    ]);
    const [
      providersPayload,
      curatorPayload,
      eventPayload,
      aiJobsPayload,
      referencePayload,
    ] = await Promise.all([
      providersResponse.json() as Promise<ProviderPayload>,
      curatorResponse.json() as Promise<CuratorPayload>,
      eventResponse.json() as Promise<EventPayload>,
      aiJobsResponse.json() as Promise<AiJobsPayload>,
      referenceResponse.json() as Promise<ReferencePayload>,
    ]);

    if (
      !providersPayload.ok ||
      !curatorPayload.ok ||
      !eventPayload.ok ||
      !aiJobsPayload.ok ||
      !referencePayload.ok
    ) {
      setError(messages.remote.errors.commandFailed);
      return;
    }

    setError("");
    setProviders(providersPayload.providers ?? []);
    setCuratorRuns(curatorPayload.runs ?? []);
    setEventRuns(eventPayload.runs ?? []);
    setBudget(aiJobsPayload.budget ?? null);
    setReferenceImages(referencePayload.images ?? []);
    initializeProviderSelection(providersPayload.providers ?? []);
  }, [initializeProviderSelection, messages, token]);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void loadState().catch((requestError) => {
        if (!cancelled) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : String(requestError),
          );
        }
      });
    };
    const timer = window.setInterval(load, 2500);
    load();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loadState]);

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

  const addTheme = useCallback(() => {
    setThemes((current) =>
      current.length >= MAX_AUTOPILOT_THEMES ? current : [...current, ""],
    );
    setThemeReferenceIds((current) =>
      current.length >= MAX_AUTOPILOT_THEMES ? current : [...current, []],
    );
  }, []);

  const updateTheme = useCallback((index: number, value: string) => {
    setThemes((current) =>
      current.map((theme, themeIndex) =>
        themeIndex === index ? value : theme,
      ),
    );
  }, []);

  const removeTheme = useCallback((index: number) => {
    setThemes((current) =>
      current.length <= 1
        ? current
        : current.filter((_, themeIndex) => themeIndex !== index),
    );
    setThemeReferenceIds((current) =>
      current.length <= 1
        ? current
        : current.filter((_, themeIndex) => themeIndex !== index),
    );
  }, []);

  const uploadReferenceForTheme = useCallback(
    async (file: File | null | undefined, themeIndex: number) => {
      if (!file || uploadingReferenceIndex !== null) {
        return;
      }

      setUploadingReferenceIndex(themeIndex);
      setError("");

      try {
        const response = await fetch(
          referenceImageUploadUrl(token, file.name),
          {
            method: "POST",
            headers: {
              "content-type": file.type || "application/octet-stream",
            },
            body: file,
          },
        );
        const payload = (await response.json()) as {
          ok?: boolean;
          image?: AiReferenceImageStatus;
          images?: AiReferenceImageStatus[];
          error?: string;
        };

        if (!payload.ok || !payload.image) {
          setError(payload.error ?? messages.remote.errors.commandFailed);
          return;
        }

        setReferenceImages(payload.images ?? [payload.image]);
        setThemeReferenceIds((current) =>
          current.map((ids, index) =>
            index === themeIndex
              ? [payload.image!.id, ...ids].slice(0, 3)
              : ids,
          ),
        );
      } catch (requestError) {
        setError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
      } finally {
        setUploadingReferenceIndex(null);
      }
    },
    [messages, token, uploadingReferenceIndex],
  );

  const startAutopilot = useCallback(async () => {
    if (needsCostConfirmation && !costConfirmed) {
      setError(messages.operations.remoteAutopilotCostRequired);
      return;
    }

    if (budgetExceeded) {
      setError(messages.operations.autopilotBudgetExceeded);
      return;
    }

    if (!canStart) {
      setError(messages.operations.remoteAutopilotSourceRequired);
      return;
    }

    setBusy(true);
    setCancelling(false);
    setError("");
    setNotice(messages.operations.remoteAutopilotStarted);
    onPendingActionChange?.(aiActive ? "event" : "discovery");
    const tracker = createPendingRemoteAutopilot();
    pendingAutopilotRef.current = tracker;

    try {
      if (shouldRunDiscovery) {
        const curatorRun = await postRemoteRun<CuratorRunStatus>({
          path: "/api/curator/runs",
          token,
          signal: tracker.abortController.signal,
          body: buildSetAutopilotCuratorRequest({
            aiActive,
            aiBudgetBaselineUsd: budget?.committedOrReservedUsd ?? 0,
            aiBudgetUsd: budgetUsd,
            aiConfirmedCost: eventMock || costConfirmed,
            aiMock: eventMock,
            aiPresetIds: eventPresetIds,
            aiSeconds: 8,
            bpm: currentBpm ?? null,
            maxDownloads: plan.maxDownloads,
            maxDurationSeconds: 420,
            minDurationSeconds: 45,
            minQualityScore: 0.35,
            providers: selectedConfiguredProviders,
            rejectTags: parseTerms(DEFAULT_AUTOPILOT_REJECT_TERMS),
            runtimeMinutes,
            searchStyle,
            songContext,
            style,
            targetCount: plan.targetCount,
            themes,
            themeReferenceIds,
          }),
        });

        if (curatorRun?.id) {
          tracker.curatorRunIds.add(curatorRun.id);
        }

        if (tracker.cancelled) {
          await cancelTrackedRemoteAutopilot(tracker, token);
          await loadState();
          return;
        }
      }

      if (aiActive) {
        const eventRun = await postRemoteRun<EventModeRunStatus>({
          path: "/api/event-mode/runs",
          token,
          signal: tracker.abortController.signal,
          body: {
            presetIds: eventPresetIds,
            targetCount: aiClipCount,
            seconds: 8,
            mock: eventMock,
            confirmedCost: eventMock || costConfirmed,
            referenceImageConsentConfirmed: themeReferenceIds.some(
              (ids) => ids.length > 0,
            ),
            note: buildAutopilotNote(style, themes),
            notes: buildAutopilotAiNoteRequests(
              style,
              themes,
              themeReferenceIds,
            ),
            trackContext: {
              ...buildAiTrackContext({
                genre: style,
                bpm: currentBpm,
                songContext,
              }),
            },
          },
        });

        if (eventRun?.id) {
          tracker.eventRunIds.add(eventRun.id);
        }

        if (tracker.cancelled) {
          await cancelTrackedRemoteAutopilot(tracker, token);
          await loadState();
          return;
        }
      }

      await loadState();
    } catch (requestError) {
      if (tracker.cancelled && isAbortError(requestError)) {
        setNotice(messages.operations.feedback.cancelRequested);
        await loadState();
        return;
      }

      setNotice("");
      setError(
        requestError instanceof Error
          ? requestError.message
          : String(requestError),
      );
    } finally {
      if (pendingAutopilotRef.current === tracker) {
        pendingAutopilotRef.current = null;
      }

      setBusy(false);
      onPendingActionChange?.(null);
    }
  }, [
    aiClipCount,
    aiActive,
    budget,
    budgetExceeded,
    budgetUsd,
    canStart,
    costConfirmed,
    currentBpm,
    eventMock,
    eventPresetIds,
    loadState,
    messages,
    onPendingActionChange,
    plan.maxDownloads,
    plan.targetCount,
    runtimeMinutes,
    searchStyle,
    selectedConfiguredProviders,
    shouldRunDiscovery,
    songContext,
    style,
    themes,
    themeReferenceIds,
    token,
    needsCostConfirmation,
  ]);

  const cancelAutopilot = useCallback(async () => {
    if (cancelling) {
      return;
    }

    const tracker = pendingAutopilotRef.current;
    setCancelling(true);

    if (tracker) {
      tracker.cancelled = true;
      tracker.abortController.abort();
    }

    const cancellations = [
      ...curatorRuns
        .filter((run) => run.status === "running")
        .map((run) => `/api/curator/runs/${run.id}/cancel`),
      ...eventRuns
        .filter((run) => run.status === "queued" || run.status === "running")
        .map((run) => `/api/event-mode/runs/${run.id}/cancel`),
      ...[...(tracker?.curatorRunIds ?? [])].map(
        (id) => `/api/curator/runs/${id}/cancel`,
      ),
      ...[...(tracker?.eventRunIds ?? [])].map(
        (id) => `/api/event-mode/runs/${id}/cancel`,
      ),
    ];
    const cancellationPaths = [...new Set(cancellations)];

    if (!cancellationPaths.length) {
      try {
        setNotice(messages.operations.feedback.cancelRequested);
        await loadState();
      } finally {
        setBusy(false);
        setCancelling(false);
      }
      return;
    }

    setBusy(true);
    setError("");

    try {
      await Promise.all(
        cancellationPaths.map((path) =>
          postRemoteRun<unknown>({ path, token, body: {} }),
        ),
      );
      setNotice(messages.operations.feedback.cancelled);
      await loadState();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : String(requestError),
      );
    } finally {
      setBusy(false);
      setCancelling(false);
    }
  }, [cancelling, curatorRuns, eventRuns, loadState, messages, token]);

  return (
    <section className="remote-card remote-autopilot-card">
      <div className="remote-card-heading remote-autopilot-heading">
        <div>
          <h2>{messages.operations.tabAutopilot}</h2>
          <p>{messages.operations.eventModeSubtitle}</p>
        </div>
        {displayStatus ? (
          <span className={`remote-autopilot-status ${displayStatus}`}>
            {messages.operations.status[displayStatus]}
          </span>
        ) : null}
      </div>

      <RemoteAutopilotStartPanel
        canStart={canStart}
        cancelling={cancelling}
        costConfirmation={
          needsCostConfirmation
            ? {
                checked: costConfirmed,
                label: formatRemoteText(
                  messages.operations.remoteAutopilotCostConfirm,
                  { cost: `$${estimatedCost.toFixed(2)}` },
                ),
                onChange: setCostConfirmed,
              }
            : undefined
        }
        messages={messages}
        providersLoaded={providersLoaded}
        readiness={readiness}
        running={running}
        onCancel={() => void cancelAutopilot()}
        onStart={() => void startAutopilot()}
      />

      <AutopilotSetProgress messages={messages} progress={setProgress} />
      {needsCostConfirmation || aiBlocked ? (
        <AiBudgetSummaryCard budget={budget} messages={messages} />
      ) : null}

      <div className="remote-autopilot-summary">
        <RemoteAutopilotMetric
          hint={messages.operations.autopilotAutoCalculated}
          label={messages.operations.targetCount}
          value={String(summaryTargetCount)}
        />
        <RemoteAutopilotMetric
          hint={`${messages.operations.maxDownloads}: ${plan.maxDownloads}`}
          label={messages.operations.bufferClips}
          value={String(plan.bufferCount)}
        />
        <RemoteAutopilotMetric
          hint={messages.operations.autopilotAutoCalculated}
          label={messages.operations.estimatedClipDuration}
          value={formatPlanDuration(plan.estimatedClipSeconds)}
        />
        <RemoteAutopilotMetric
          label={lastSummaryMetric.label}
          value={lastSummaryMetric.value}
        />
      </div>

      <section
        aria-label={messages.operations.autopilotBreakdown}
        className="remote-autopilot-breakdown"
      >
        <span>
          <strong>{discoveryClipCount}</strong>
          <em>{messages.operations.autopilotDiscoveryClips}</em>
        </span>
        {aiActive ? (
          <span>
            <strong>{aiClipCount}</strong>
            <em>{messages.operations.autopilotAiClips}</em>
          </span>
        ) : null}
        <span>
          <strong>{activeSourceCount}</strong>
          <em>{messages.operations.autopilotActiveSources}</em>
        </span>
      </section>

      <AutopilotFlowPlan
        aiClipCount={aiClipCount}
        aiEnabled={aiActive}
        discoveryClipCount={discoveryClipCount}
        discoverySourceCount={selectedConfiguredProviders.length}
        messages={messages}
        runtimeMinutes={runtimeMinutes}
        totalClipCount={plannedClipCount}
      />

      {startBlockedMessage ? (
        <p className="remote-ai-note warning-note">{startBlockedMessage}</p>
      ) : null}

      <section className="remote-autopilot-section">
        <h3>{messages.operations.autopilotSourceMix}</h3>
        <p className="remote-autopilot-section-note">
          {messages.operations.autopilotSourceMixHint}
        </p>
        <div className="remote-autopilot-source-summary">
          <span>{messages.operations.autopilotSelectedSources}</span>
          <strong>{sourceSummary}</strong>
        </div>
        <div className="remote-provider-chip-list">
          {discoveryProviders.map((provider) => (
            <label
              className={sourceCardClass({
                configured: provider.configured,
                selected:
                  provider.configured &&
                  selectedProviderIds.includes(provider.id),
              })}
              key={provider.id}
            >
              <input
                checked={
                  provider.configured &&
                  selectedProviderIds.includes(provider.id)
                }
                disabled={!provider.configured}
                type="checkbox"
                onChange={(event) =>
                  toggleProvider(provider.id, event.currentTarget.checked)
                }
              />
              <span className="remote-provider-chip-main">
                <strong>{provider.name}</strong>
                <em>{providerTypeLabel(messages, provider.kind)}</em>
              </span>
              <small>
                {provider.configured
                  ? messages.operations.configured
                  : messages.operations.missingKey}
              </small>
            </label>
          ))}
          <label
            className={sourceCardClass({
              configured: aiConfigured,
              selected: aiActive,
            })}
          >
            <input
              checked={aiActive}
              disabled={!aiConfigured || aiBlocked}
              type="checkbox"
              onChange={(event) => {
                setIncludeAi(event.currentTarget.checked);
                setCostConfirmed(false);
              }}
            />
            <span className="remote-provider-chip-main">
              <strong>{messages.operations.autopilotAiSource}</strong>
              <em>{messages.operations.autopilotSourceTypeAi}</em>
            </span>
            <small>
              {aiBlocked
                ? messages.operations.aiProviderSpendCapTitle
                : aiConfigured
                  ? messages.operations.configured
                  : messages.operations.missingKey}
            </small>
          </label>
        </div>
      </section>

      <section className="remote-autopilot-section">
        <h3>{messages.operations.autopilotRuntime}</h3>
        <div className="remote-autopilot-field-grid">
          <label className="remote-field-stack">
            <span>{messages.operations.discoveryStyle}</span>
            <input
              type="text"
              value={style}
              onChange={(event) => setStyle(event.currentTarget.value)}
            />
          </label>
          <SongContextFields
            context={songContext}
            messages={messages}
            variant="remote"
            onChange={setSongContext}
          />
          <PromptPreview
            hint={messages.operations.promptPreviewHint}
            items={[
              {
                label: messages.operations.promptPreviewSearch,
                value: searchStyle,
              },
              {
                label: messages.operations.promptPreviewAutopilot,
                value: buildAutopilotNote(style, themes),
              },
              ...songContextPreviewItems(messages, songContext),
            ]}
            title={messages.operations.promptPreview}
            variant="remote"
          />
          <label className="remote-field-stack">
            <span>{messages.operations.autopilotDurationMinutes}</span>
            <input
              max="480"
              min="10"
              type="number"
              value={runtimeMinutes}
              onChange={(event) =>
                setRuntimeMinutes(Number(event.currentTarget.value))
              }
            />
          </label>
        </div>
        <RemoteAutopilotThemeList
          aiActive={aiActive}
          messages={messages}
          referenceImages={referenceImages}
          themeReferenceIds={themeReferenceIds}
          themes={themes}
          token={token}
          uploadingReferenceIndex={uploadingReferenceIndex}
          onAddTheme={addTheme}
          onRemoveTheme={removeTheme}
          onUpdateTheme={updateTheme}
          onUploadReferenceFile={(file, themeIndex) =>
            void uploadReferenceForTheme(file, themeIndex)
          }
        />
        {aiActive ? (
          <label className="remote-toggle">
            <input
              checked={eventMock}
              type="checkbox"
              onChange={(event) => {
                setEventMock(event.currentTarget.checked);
                setCostConfirmed(false);
              }}
            />
            <span>{messages.operations.eventMock}</span>
          </label>
        ) : null}
        {needsCostConfirmation ? (
          <label className="remote-field-stack">
            <span>{messages.operations.autopilotBudget}</span>
            <input
              max="100"
              min="0"
              step="0.5"
              type="number"
              value={budgetUsd}
              onChange={(event) => {
                setBudgetUsd(Number(event.currentTarget.value));
                setCostConfirmed(false);
              }}
            />
          </label>
        ) : null}
        {budgetExceeded ? (
          <p className="remote-ai-note warning-note">
            {messages.operations.autopilotBudgetExceeded}
          </p>
        ) : null}
      </section>

      {notice ? <p className="remote-ai-note">{notice}</p> : null}
      {error ? <p className="remote-error">{error}</p> : null}
    </section>
  );
}

function formatRemoteText(
  template: string,
  values: Record<string, string | number>,
): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

function formatPlanDuration(seconds: number): string {
  if (seconds >= 60) {
    return `${Math.round(seconds / 60)}m`;
  }

  return `${seconds}s`;
}

function RemoteAutopilotMetric({
  hint,
  label,
  value,
}: {
  hint?: string;
  label: string;
  value: string;
}) {
  return (
    <span>
      <strong>{value}</strong>
      <em>{label}</em>
      {hint ? <small>{hint}</small> : null}
    </span>
  );
}

function sourceCardClass({
  configured,
  selected,
}: {
  configured: boolean;
  selected: boolean;
}): string {
  return [
    "remote-provider-chip",
    selected ? "selected" : "",
    configured ? "" : "disabled",
  ]
    .filter(Boolean)
    .join(" ");
}

function providerTypeLabel(
  messages: Messages,
  kind: ProviderOpsStatus["kind"],
): string {
  if (kind === "local") {
    return messages.operations.autopilotSourceTypeLocal;
  }

  if (kind === "stock") {
    return messages.operations.autopilotSourceTypeStock;
  }

  if (kind === "track") {
    return messages.operations.autopilotSourceTypeTrack;
  }

  return messages.operations.autopilotSourceTypeNetwork;
}

type ProviderPayload =
  { ok: true; providers: ProviderOpsStatus[] } | { ok?: false; error?: string };
type CuratorPayload =
  { ok: true; runs: CuratorRunStatus[] } | { ok?: false; error?: string };
type EventPayload =
  { ok: true; runs: EventModeRunStatus[] } | { ok?: false; error?: string };
type AiJobsPayload =
  | { ok: true; budget?: AiVideoBudgetSummary | null }
  | { ok?: false; error?: string };
type ReferencePayload = AiReferenceImagesPayload;
