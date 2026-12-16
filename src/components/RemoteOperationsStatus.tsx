import { Loader2, X, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Messages } from "../i18n";
import { OperationActivityList } from "./OperationActivityList";
import {
  buildOperationActivityItems,
  isActiveOperation,
  type OperationActivityItem,
} from "./operationActivity";
import {
  cancelRemoteOperation,
  cancelRemoteOperations,
  loadRemoteOperationCollections,
  remoteOperationCancelNotice,
} from "./remoteOperationsApi";

export function RemoteOperationsStatus({
  messages,
  onClose,
  showRecent = true,
  token,
}: {
  messages: Messages;
  onClose?: () => void;
  showRecent?: boolean;
  token: string;
}) {
  const [curatorRuns, setCuratorRuns] = useState<CuratorRunStatus[]>([]);
  const [eventRuns, setEventRuns] = useState<EventModeRunStatus[]>([]);
  const [trackPregenerationRuns, setTrackPregenerationRuns] = useState<
    TrackPregenerationRunStatus[]
  >([]);
  const [aiJobs, setAiJobs] = useState<AiVideoJobStatus[]>([]);
  const [uploadSession, setUploadSession] =
    useState<UploadSessionStatus | null>(null);
  const [uploadSessions, setUploadSessions] = useState<UploadSessionStatus[]>(
    [],
  );
  const [cancellingId, setCancellingId] = useState("");
  const [cancellingAll, setCancellingAll] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadOperations = useCallback(async () => {
    const nextOperations = await loadRemoteOperationCollections(token);

    setError("");
    setCuratorRuns(nextOperations.curatorRuns);
    setEventRuns(nextOperations.eventRuns);
    setTrackPregenerationRuns(nextOperations.trackPregenerationRuns);
    setAiJobs(nextOperations.aiJobs);
    setUploadSession(nextOperations.uploadSession);
    setUploadSessions(nextOperations.uploadSessions);
  }, [token]);

  useEffect(() => {
    let cancelled = false;

    const load = () => {
      void loadOperations().catch((requestError) => {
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
  }, [loadOperations]);

  const activityItems = useMemo(
    () =>
      buildOperationActivityItems({
        aiJobs,
        curatorRuns,
        eventRuns,
        messages,
        trackPregenerationRuns,
        uploadSession,
        uploadSessions,
      }),
    [
      aiJobs,
      curatorRuns,
      eventRuns,
      messages,
      trackPregenerationRuns,
      uploadSession,
      uploadSessions,
    ],
  );
  const activeOperations = activityItems.filter(isActiveOperation);
  const recentOperations = activityItems.filter(
    (item) => !isActiveOperation(item),
  );

  const cancelOperation = useCallback(
    async (operation: OperationActivityItem) => {
      setCancellingId(operation.id);

      try {
        const payload = await cancelRemoteOperation(operation, token);

        setError("");
        setNotice(remoteOperationCancelNotice(messages, [payload]));
        await loadOperations();
      } catch (requestError) {
        setError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
      } finally {
        setCancellingId("");
      }
    },
    [loadOperations, messages, token],
  );

  const cancelAllOperations = useCallback(async () => {
    if (!activeOperations.length) {
      return;
    }

    setCancellingAll(true);
    setNotice("");

    try {
      const payloads = await cancelRemoteOperations(activeOperations, token);

      setError("");
      setNotice(remoteOperationCancelNotice(messages, payloads));
      await loadOperations();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : String(requestError),
      );
    } finally {
      setCancellingAll(false);
    }
  }, [activeOperations, loadOperations, messages, token]);

  return (
    <section className="remote-card remote-operations-card">
      <div className="remote-card-heading">
        <h2>{messages.operations.activeOperations}</h2>
        <div className="remote-card-heading-actions">
          {activeOperations.length ? (
            <RemoteOperationsCancelAllButton
              cancelling={cancellingAll}
              messages={messages}
              onClick={() => void cancelAllOperations()}
            />
          ) : null}
          {onClose ? (
            <button
              aria-label={messages.controls.close}
              className="remote-inline-neutral"
              type="button"
              onClick={onClose}
            >
              <X size={15} />
              <span>{messages.controls.close}</span>
            </button>
          ) : null}
        </div>
      </div>
      {error ? <p className="remote-error">{error}</p> : null}
      {notice ? <p className="remote-ai-note">{notice}</p> : null}
      <OperationActivityList
        cancellingId={cancellingId}
        disabled={cancellingAll}
        emptyLabel={messages.operations.noActiveOperations}
        items={activeOperations}
        messages={messages}
        onCancel={(operation) => void cancelOperation(operation)}
      />
      {showRecent ? (
        <div className="operation-activity-section">
          <h3>{messages.operations.recentOperations}</h3>
          <OperationActivityList
            emptyLabel={messages.operations.noRecentOperations}
            items={recentOperations.slice(0, 4)}
            messages={messages}
          />
        </div>
      ) : null}
    </section>
  );
}

export function RemoteOperationsCancelAllButton({
  cancelling,
  messages,
  onClick,
}: {
  cancelling: boolean;
  messages: Messages;
  onClick: () => void;
}) {
  const label = cancelling
    ? messages.operations.cancelAllRunsPending
    : messages.operations.cancelAllRuns;

  return (
    <button
      aria-busy={cancelling}
      className="remote-inline-danger"
      disabled={cancelling}
      title={label}
      type="button"
      onClick={onClick}
    >
      {cancelling ? (
        <Loader2 className="spin-icon" size={15} />
      ) : (
        <XCircle size={15} />
      )}
      <span>{label}</span>
    </button>
  );
}
