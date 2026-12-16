import {
  Activity,
  Bot,
  ChevronDown,
  CloudUpload,
  Loader2,
  ListPlus,
  Music2,
  XCircle,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Messages } from "../i18n";
import type { BeatClockState } from "../lib/beatClock";
import type { MediaClip } from "../lib/player";
import {
  buildPendingOperationActivityItem,
  buildOperationActivityItems,
  isPendingOperationActivityItem,
  isActiveOperation,
  type OperationActivityItem,
  type PendingOperationAction,
} from "./operationActivity";
import {
  cancelRemoteOperation,
  cancelRemoteOperations,
  loadRemoteOperationCollections,
  remoteOperationCancelNotice,
} from "./remoteOperationsApi";
import { RemoteAiPanel } from "./RemoteAiPanel";
import { RemoteAutopilotPanel } from "./RemoteAutopilotPanel";
import { RemoteOperationsStatus } from "./RemoteOperationsStatus";
import { RemoteTrackProviderPanel } from "./RemoteTrackProviderPanel";
import { RemoteUploadPanel } from "./RemoteUploadPanel";

type RemoteCreatePanelProps = {
  beatClockState: BeatClockState | null;
  libraryClips: MediaClip[];
  messages: Messages;
  onUploadReady?: (
    file: UploadFileStatus,
    session: UploadSessionStatus,
  ) => void;
  playlistClips: MediaClip[];
  token: string;
};

type RemoteCreateTabId = "autopilot" | "upload" | "ai";
type RemoteCreateActivity = {
  activeOperations: OperationActivityItem[];
  autopilot: number;
  ai: number;
  operations: number;
  recentOperations: OperationActivityItem[];
  trackPregenerationRuns: TrackPregenerationRunStatus[];
  upload: number;
};

const EMPTY_ACTIVITY: RemoteCreateActivity = {
  activeOperations: [],
  autopilot: 0,
  ai: 0,
  operations: 0,
  recentOperations: [],
  trackPregenerationRuns: [],
  upload: 0,
};

export function RemoteCreatePanel({
  beatClockState,
  libraryClips,
  messages,
  onUploadReady,
  playlistClips,
  token,
}: RemoteCreatePanelProps) {
  const [activeTab, setActiveTab] = useState<RemoteCreateTabId>("autopilot");
  const [activity, setActivity] =
    useState<RemoteCreateActivity>(EMPTY_ACTIVITY);
  const [pendingAction, setPendingAction] =
    useState<PendingOperationAction | null>(null);
  const [activityError, setActivityError] = useState("");
  const [activityNotice, setActivityNotice] = useState("");
  const [operationsOpen, setOperationsOpen] = useState(false);
  const [cancellingAll, setCancellingAll] = useState(false);
  const [cancellingOperationId, setCancellingOperationId] = useState("");
  const visibleActivity = useMemo(
    () => activityWithPending(activity, pendingAction, messages),
    [activity, messages, pendingAction],
  );
  const runningLabel = messages.operations.status.running;
  const autopilotBadge = visibleActivity.autopilot > 0 ? runningLabel : "";
  const uploadBadge =
    visibleActivity.upload > 0 ? String(visibleActivity.upload) : "";
  const aiBadge = visibleActivity.ai > 0 ? String(visibleActivity.ai) : "";

  const loadActivity = useCallback(async (): Promise<RemoteCreateActivity> => {
    const nextOperations = await loadRemoteOperationCollections(token);
    const allOperations = buildOperationActivityItems({
      aiJobs: nextOperations.aiJobs,
      curatorRuns: nextOperations.curatorRuns,
      eventRuns: nextOperations.eventRuns,
      messages,
      trackPregenerationRuns: nextOperations.trackPregenerationRuns,
      uploadSessions: nextOperations.uploadSessions,
    });
    const activeOperations = allOperations.filter(isActiveOperation);
    const recentOperations = allOperations
      .filter((operation) => !isActiveOperation(operation))
      .slice(0, 2);

    const aiCount = activeOperations.filter(
      (operation) => operation.kind === "ai",
    ).length;
    const uploadCount = activeOperations.filter(
      (operation) => operation.kind === "upload",
    ).length;
    const autopilotCount = activeOperations.length - aiCount - uploadCount;

    return {
      activeOperations,
      autopilot: autopilotCount,
      ai: aiCount,
      operations: activeOperations.length,
      recentOperations,
      trackPregenerationRuns: nextOperations.trackPregenerationRuns,
      upload: uploadCount,
    };
  }, [messages, token]);

  useEffect(() => {
    if (!token) {
      return;
    }

    let cancelled = false;
    const load = () => {
      void loadActivity()
        .then((nextActivity) => {
          if (!cancelled) {
            setActivityError("");
            setActivity(nextActivity);
          }
        })
        .catch((requestError) => {
          if (!cancelled) {
            setActivityError(
              requestError instanceof Error
                ? requestError.message
                : String(requestError),
            );
            setActivity(EMPTY_ACTIVITY);
          }
        });
    };
    const timer = window.setInterval(load, 2500);
    load();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loadActivity, token]);

  const cancelAllOperations = useCallback(async () => {
    if (!activity.activeOperations.length) {
      return;
    }

    setCancellingAll(true);
    setActivityError("");
    setActivityNotice("");

    try {
      const payloads = await cancelRemoteOperations(
        activity.activeOperations,
        token,
      );
      setActivityNotice(remoteOperationCancelNotice(messages, payloads));
      setActivity(await loadActivity());
    } catch (requestError) {
      setActivityError(
        requestError instanceof Error
          ? requestError.message
          : String(requestError),
      );
    } finally {
      setCancellingAll(false);
    }
  }, [activity.activeOperations, loadActivity, messages, token]);

  const cancelOperation = useCallback(
    async (operation: OperationActivityItem) => {
      setCancellingOperationId(operation.id);
      setActivityError("");
      setActivityNotice("");

      try {
        const payload = await cancelRemoteOperation(operation, token);

        setActivityNotice(remoteOperationCancelNotice(messages, [payload]));
        setActivity(await loadActivity());
      } catch (requestError) {
        setActivityError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
      } finally {
        setCancellingOperationId("");
      }
    },
    [loadActivity, messages, token],
  );

  return (
    <section className="remote-create-workspace">
      <nav
        aria-label={messages.remote.createNavigationLabel}
        className="remote-create-tabs"
      >
        <RemoteCreateTabButton
          active={activeTab === "autopilot"}
          badge={autopilotBadge}
          icon={<ListPlus size={16} />}
          label={messages.remote.createTabs.autopilot}
          onClick={() => setActiveTab("autopilot")}
        />
        <RemoteCreateTabButton
          active={activeTab === "upload"}
          badge={uploadBadge}
          icon={<CloudUpload size={16} />}
          label={messages.remote.createTabs.upload}
          onClick={() => setActiveTab("upload")}
        />
        <RemoteCreateTabButton
          active={activeTab === "ai"}
          badge={aiBadge}
          icon={<Bot size={16} />}
          label={messages.remote.createTabs.ai}
          onClick={() => setActiveTab("ai")}
        />
      </nav>

      <RemoteCreateModeHeader
        activeTab={activeTab}
        activity={visibleActivity}
        messages={messages}
      />

      {!operationsOpen ? (
        <RemoteCreateActivityBar
          activity={visibleActivity}
          cancellingAll={cancellingAll}
          cancellingId={cancellingOperationId}
          error={activityError}
          operationsOpen={operationsOpen}
          messages={messages}
          notice={activityNotice}
          onCancelAll={() => void cancelAllOperations()}
          onCancelOperation={(operation) => void cancelOperation(operation)}
          onOpenOperations={() => setOperationsOpen(true)}
        />
      ) : null}

      {operationsOpen ? (
        <RemoteOperationsStatus
          messages={messages}
          token={token}
          onClose={() => setOperationsOpen(false)}
        />
      ) : null}

      <details className="remote-track-disclosure">
        <summary>
          <Music2 aria-hidden="true" size={16} />
          <span>{messages.operations.trackSources}</span>
          <ChevronDown
            aria-hidden="true"
            className="remote-track-disclosure-chevron"
            size={16}
          />
        </summary>
        <RemoteTrackProviderPanel
          messages={messages}
          playlistClips={playlistClips}
          token={token}
          trackPregenerationRuns={activity.trackPregenerationRuns}
        />
      </details>

      {activeTab === "autopilot" ? (
        <RemoteAutopilotPanel
          beatClockState={beatClockState}
          libraryClips={libraryClips}
          messages={messages}
          playlistClips={playlistClips}
          token={token}
          onPendingActionChange={setPendingAction}
        />
      ) : null}
      {activeTab === "upload" ? (
        <RemoteUploadPanel
          messages={messages}
          token={token}
          onUploadReady={onUploadReady}
        />
      ) : null}
      {activeTab === "ai" ? (
        <RemoteAiPanel
          beatClockState={beatClockState}
          messages={messages}
          token={token}
          onPendingActionChange={setPendingAction}
        />
      ) : null}
    </section>
  );
}

export function RemoteCreateActivityBar({
  activity,
  cancellingAll,
  cancellingId,
  error,
  operationsOpen,
  messages,
  notice,
  onCancelAll,
  onCancelOperation,
  onOpenOperations,
}: {
  activity: RemoteCreateActivity;
  cancellingAll: boolean;
  cancellingId: string;
  error: string;
  operationsOpen: boolean;
  messages: Messages;
  notice: string;
  onCancelAll: () => void;
  onCancelOperation: (operation: OperationActivityItem) => void;
  onOpenOperations: () => void;
}) {
  const summary =
    activity.operations === 0
      ? messages.operations.operationSummaryIdle
      : activity.operations === 1
        ? messages.operations.operationSummarySingular
        : formatRemoteCreateText(messages.operations.operationSummary, {
            count: activity.operations,
          });
  const visibleOperations = activity.activeOperations.slice(0, 2);
  const cancelableOperationCount = activity.activeOperations.filter(
    (operation) => !isPendingOperationActivityItem(operation),
  ).length;
  const latestOperation = activity.recentOperations[0] ?? null;
  const hiddenOperationCount =
    activity.activeOperations.length - visibleOperations.length;
  const barTone = error ? "error" : activity.operations ? "active" : "idle";
  const isQuietIdle =
    !activity.operations && !latestOperation && !notice && !error;
  const cancelAllLabel = cancellingAll
    ? messages.operations.cancelAllRunsPending
    : messages.operations.cancelAllRuns;

  return (
    <section
      aria-live="polite"
      className={`remote-create-activity-bar ${barTone}${
        isQuietIdle ? " quiet" : ""
      }`}
    >
      <div className="remote-create-activity-main">
        <div className="remote-create-activity-copy">
          <span>{messages.operations.activeOperations}</span>
          <strong>{summary}</strong>
          {notice ? <em>{notice}</em> : null}
          {error ? <em className="error">{error}</em> : null}
        </div>
        {activity.operations ? (
          <div className="remote-create-activity-stats">
            <RemoteCreateActivityStat
              label={messages.operations.operationActiveShort}
              value={activity.operations}
            />
            <RemoteCreateActivityStat
              label={messages.remote.createTabs.autopilot}
              value={activity.autopilot}
            />
            <RemoteCreateActivityStat
              label={messages.remote.createTabs.ai}
              value={activity.ai}
            />
            <RemoteCreateActivityStat
              label={messages.remote.createTabs.upload}
              value={activity.upload}
            />
          </div>
        ) : null}
        {activity.activeOperations.length ? (
          <div className="remote-create-activity-list">
            {visibleOperations.map((operation) => (
              <RemoteCreateActivityItem
                cancelling={cancellingId === operation.id}
                disabled={cancellingAll}
                key={operation.id}
                messages={messages}
                operation={operation}
                onCancel={onCancelOperation}
              />
            ))}
            {hiddenOperationCount > 0 ? (
              <p className="remote-create-activity-more">
                {formatRemoteCreateText(messages.operations.operationMore, {
                  count: hiddenOperationCount,
                })}
              </p>
            ) : null}
          </div>
        ) : null}
        {!activity.operations && latestOperation ? (
          <article className="remote-create-activity-latest">
            <span>{messages.operations.operationLatestShort}</span>
            <strong>{latestOperation.title}</strong>
            <em>
              {messages.operations.status[latestOperation.status]} ·{" "}
              {latestOperation.detail}
            </em>
          </article>
        ) : null}
      </div>
      <div className="remote-create-activity-actions">
        {!operationsOpen ? (
          <button type="button" onClick={onOpenOperations}>
            <Activity size={15} />
            <span>{messages.operations.operationDetails}</span>
          </button>
        ) : null}
        {cancelableOperationCount ? (
          <button
            aria-busy={cancellingAll}
            className="danger"
            disabled={cancellingAll}
            type="button"
            onClick={onCancelAll}
          >
            {cancellingAll ? (
              <Loader2 className="spin-icon" size={15} />
            ) : (
              <XCircle size={15} />
            )}
            <span>{cancelAllLabel}</span>
          </button>
        ) : null}
      </div>
    </section>
  );
}

function RemoteCreateActivityItem({
  cancelling,
  disabled,
  messages,
  operation,
  onCancel,
}: {
  cancelling: boolean;
  disabled: boolean;
  messages: Messages;
  operation: OperationActivityItem;
  onCancel: (operation: OperationActivityItem) => void;
}) {
  const pending = isPendingOperationActivityItem(operation);
  const cancelLabel = cancelling
    ? messages.operations.cancelRunPending
    : messages.operations.cancelRun;

  return (
    <article className="remote-create-activity-item">
      <span>
        <strong>{operation.title}</strong>
        <em>
          {messages.operations.status[operation.status]} · {operation.detail}
        </em>
      </span>
      {typeof operation.progress === "number" ? (
        <i
          aria-hidden="true"
          className="remote-create-activity-progress"
          style={{ transform: `scaleX(${operation.progress})` }}
        />
      ) : null}
      {pending ? (
        <span className="remote-create-activity-pending">
          <Loader2 className="spin-icon" size={15} />
          <span>{messages.operations.pendingStartDetail}</span>
        </span>
      ) : (
        <button
          aria-busy={cancelling}
          aria-label={`${cancelLabel}: ${operation.title}`}
          className={
            cancelling
              ? "remote-create-activity-cancel cancelling"
              : "remote-create-activity-cancel"
          }
          disabled={disabled || cancelling}
          title={cancelLabel}
          type="button"
          onClick={() => onCancel(operation)}
        >
          {cancelling ? (
            <Loader2 className="spin-icon" size={15} />
          ) : (
            <XCircle size={15} />
          )}
          <span>{cancelLabel}</span>
        </button>
      )}
    </article>
  );
}

function RemoteCreateModeHeader({
  activeTab,
  activity,
  messages,
}: {
  activeTab: RemoteCreateTabId;
  activity: RemoteCreateActivity;
  messages: Messages;
}) {
  const activeCount =
    activeTab === "ai"
      ? activity.ai
      : activeTab === "upload"
        ? activity.upload
        : activity.autopilot;
  const status = activeCount
    ? formatRemoteCreateText(messages.remote.createModeRunning, {
        count: activeCount,
      })
    : messages.remote.createModeReady;

  return (
    <section className="remote-create-mode-header">
      <span>{messages.remote.createTabs[activeTab]}</span>
      <strong>{messages.remote.createModeDetails[activeTab]}</strong>
      <em className={activeCount ? "active" : ""}>{status}</em>
    </section>
  );
}

function activityWithPending(
  activity: RemoteCreateActivity,
  pendingAction: PendingOperationAction | null,
  messages: Messages,
): RemoteCreateActivity {
  if (!pendingAction) {
    return activity;
  }

  const pendingItem = buildPendingOperationActivityItem(
    pendingAction,
    messages,
  );

  if (
    activity.activeOperations.some(
      (operation) => operation.id === pendingItem.id,
    )
  ) {
    return activity;
  }

  return {
    ...activity,
    activeOperations: [pendingItem, ...activity.activeOperations],
    ai: activity.ai + (pendingItem.kind === "ai" ? 1 : 0),
    autopilot:
      activity.autopilot +
      (pendingItem.kind === "autopilot" || pendingItem.kind === "discovery"
        ? 1
        : 0),
    operations: activity.operations + 1,
    upload: activity.upload + (pendingItem.kind === "upload" ? 1 : 0),
  };
}

function RemoteCreateActivityStat({
  label,
  value,
}: {
  label: string;
  value: number;
}) {
  return (
    <span className={value > 0 ? "active" : ""}>
      <em>{label}</em>
      <strong>{value}</strong>
    </span>
  );
}

function formatRemoteCreateText(
  template: string,
  values: Record<string, number | string>,
): string {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

function RemoteCreateTabButton({
  active,
  badge,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  badge?: string;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={badge ? `${label}: ${badge}` : label}
      aria-pressed={active}
      className={active ? "remote-create-tab active" : "remote-create-tab"}
      type="button"
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
      {badge ? <strong>{badge}</strong> : null}
    </button>
  );
}
