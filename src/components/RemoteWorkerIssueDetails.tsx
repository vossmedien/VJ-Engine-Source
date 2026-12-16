import { useCallback, useEffect, useState } from "react";
import type { Messages } from "../i18n";

type RemoteWorkerIssueDetailsProps = {
  messages: Messages;
  token: string;
};

type WorkerJobFailure = {
  assetId: string | null;
  completedAt: string | null;
  createdAt: string;
  errorMessage: string;
  id: string;
  type: string;
  updatedAt: string;
};

type WorkerFailurePayload = {
  failures?: WorkerJobFailure[];
  ok?: boolean;
};

type WorkerFailureAckPayload = {
  ok?: boolean;
  result?: {
    acknowledgedCount?: number;
    failures?: WorkerJobFailure[];
    remainingCount?: number;
  } | null;
};

export function RemoteWorkerIssueDetails({
  messages,
  token,
}: RemoteWorkerIssueDetailsProps) {
  const [failures, setFailures] = useState<WorkerJobFailure[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadFailures = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/runtime/worker-errors?token=${encodeURIComponent(token)}`,
      );
      const payload = (await response.json()) as WorkerFailurePayload;

      if (!response.ok || !payload.ok) {
        throw new Error("worker_errors_failed");
      }

      setFailures(payload.failures ?? []);
    } catch {
      setError(messages.remote.errors.commandFailed);
    } finally {
      setLoading(false);
    }
  }, [messages, token]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void loadFailures();
    }, 0);

    return () => window.clearTimeout(handle);
  }, [loadFailures]);

  const acknowledgeFailures = async () => {
    setLoading(true);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch(
        [
          "/api/runtime/worker-errors/acknowledge",
          `?token=${encodeURIComponent(token)}`,
        ].join(""),
        {
          body: JSON.stringify({
            ids: failures.map((failure) => failure.id),
          }),
          headers: { "content-type": "application/json" },
          method: "POST",
        },
      );
      const payload = (await response.json()) as WorkerFailureAckPayload;

      if (!response.ok || !payload.ok) {
        throw new Error("worker_errors_ack_failed");
      }

      const acknowledgedCount = payload.result?.acknowledgedCount ?? 0;
      setFailures(payload.result?.failures ?? []);
      setNotice(
        formatCountMessage(
          messages.hardening.workerJobsAcknowledged,
          acknowledgedCount,
        ),
      );
    } catch {
      setError(messages.remote.errors.commandFailed);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="remote-worker-errors">
      <div className="remote-worker-error-actions">
        <button
          disabled={loading}
          type="button"
          onClick={() => void loadFailures()}
        >
          {loading
            ? messages.hardening.workerJobsLoading
            : messages.hardening.workerJobsDetails}
        </button>
        <button
          disabled={loading || failures.length === 0}
          type="button"
          onClick={() => void acknowledgeFailures()}
        >
          {messages.hardening.workerJobsAcknowledge}
        </button>
      </div>
      {failures.length > 0 ? (
        <div className="remote-worker-error-list">
          {failures.slice(0, 3).map((failure) => (
            <article key={failure.id}>
              <strong>
                {messages.hardening.workerJobType}: {failure.type}
              </strong>
              <span>
                {messages.hardening.workerJobUpdated}: {failure.updatedAt}
              </span>
              <p>{failure.errorMessage}</p>
            </article>
          ))}
        </div>
      ) : !loading ? (
        <p className="remote-worker-error-empty">
          {messages.hardening.workerJobsNoDetails}
        </p>
      ) : null}
      {notice ? <p className="remote-worker-error-notice">{notice}</p> : null}
      {error ? <p className="remote-worker-error-error">{error}</p> : null}
    </div>
  );
}

function formatCountMessage(template: string, count: number): string {
  return template.replace("{count}", String(count));
}
