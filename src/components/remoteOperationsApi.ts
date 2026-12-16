import type { Messages } from "../i18n";
import type { OperationActivityItem } from "./operationActivity";
import { operationCancelRoute } from "./operationRuntimeHelpers";
import { loadStoredUploadSession } from "./remoteUploadSessionStore";

export type RemoteOperationCollections = {
  aiJobs: AiVideoJobStatus[];
  curatorRuns: CuratorRunStatus[];
  eventRuns: EventModeRunStatus[];
  trackPregenerationRuns: TrackPregenerationRunStatus[];
  uploadSession: UploadSessionStatus | null;
  uploadSessions: UploadSessionStatus[];
};

export type RemoteOperationCancelResult = {
  error?: string;
  file?: { status?: string } | null;
  job?: { status?: string } | null;
  ok?: boolean;
  run?: { status?: string } | null;
  session?: UploadSessionStatus | null;
};

type OperationsPayload<TValue> =
  | { ok: true; runs: TValue[]; jobs?: never }
  | { ok: true; jobs: TValue[]; runs?: never }
  | { ok?: false; error?: string };

type UploadSessionsPayload =
  | { ok: true; sessions: UploadSessionStatus[] }
  | { ok?: false; error?: string };

export async function loadRemoteOperationCollections(
  token: string,
): Promise<RemoteOperationCollections> {
  const [
    curatorResponse,
    eventResponse,
    aiResponse,
    trackPregenerationResponse,
    uploadResponse,
  ] = await Promise.all([
    fetch(`/api/curator/runs?token=${encodeURIComponent(token)}`),
    fetch(`/api/event-mode/runs?token=${encodeURIComponent(token)}`),
    fetch(`/api/ai-video/jobs?token=${encodeURIComponent(token)}`),
    fetch(`/api/track-pregeneration/runs?token=${encodeURIComponent(token)}`),
    fetch(`/api/uploads/sessions?token=${encodeURIComponent(token)}`),
  ]);
  const [
    curatorPayload,
    eventPayload,
    aiPayload,
    trackPregenerationPayload,
    uploadPayload,
    uploadSession,
  ] = await Promise.all([
    curatorResponse.json() as Promise<OperationsPayload<CuratorRunStatus>>,
    eventResponse.json() as Promise<OperationsPayload<EventModeRunStatus>>,
    aiResponse.json() as Promise<OperationsPayload<AiVideoJobStatus>>,
    trackPregenerationResponse.json() as Promise<
      OperationsPayload<TrackPregenerationRunStatus>
    >,
    uploadResponse.json() as Promise<UploadSessionsPayload>,
    loadStoredUploadSession(),
  ]);

  if (
    !curatorPayload.ok ||
    !eventPayload.ok ||
    !aiPayload.ok ||
    !trackPregenerationPayload.ok ||
    !uploadPayload.ok
  ) {
    throw new Error(
      payloadError(curatorPayload) ??
        payloadError(eventPayload) ??
        payloadError(aiPayload) ??
        payloadError(trackPregenerationPayload) ??
        payloadError(uploadPayload) ??
        "remote_operations_failed",
    );
  }

  const uploadSessions = mergeUploadSessions(
    uploadPayload.sessions ?? [],
    uploadSession,
  );

  return {
    aiJobs: aiPayload.jobs ?? [],
    curatorRuns: curatorPayload.runs ?? [],
    eventRuns: eventPayload.runs ?? [],
    trackPregenerationRuns: trackPregenerationPayload.runs ?? [],
    uploadSession: uploadSession ?? uploadSessions[0] ?? null,
    uploadSessions,
  };
}

export async function cancelRemoteOperation(
  operation: OperationActivityItem,
  token: string,
): Promise<RemoteOperationCancelResult> {
  const response = await fetch(cancelUrlForOperation(operation, token), {
    method: "POST",
  });
  const payload = (await response.json()) as RemoteOperationCancelResult;

  if (!payload.ok) {
    throw new Error(payload.error ?? "remote_cancel_failed");
  }

  if (operation.kind === "upload" && payload.session) {
    return {
      ...payload,
      file:
        payload.session.files.find((file) => file.id === operation.id) ?? null,
    };
  }

  return payload;
}

export async function cancelRemoteOperations(
  operations: OperationActivityItem[],
  token: string,
): Promise<RemoteOperationCancelResult[]> {
  const results = await Promise.allSettled(
    operations.map((operation) => cancelRemoteOperation(operation, token)),
  );
  const payloads = results
    .filter(
      (result): result is PromiseFulfilledResult<RemoteOperationCancelResult> =>
        result.status === "fulfilled",
    )
    .map((result) => result.value);

  if (payloads.length) {
    return payloads;
  }

  const firstError = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );

  throw firstError?.reason instanceof Error
    ? firstError.reason
    : new Error("remote_cancel_failed");
}

export function remoteOperationCancelNotice(
  messages: Messages,
  payloads: RemoteOperationCancelResult[],
): string {
  const cancelledCount = payloads.filter(
    remoteOperationCancelWasApplied,
  ).length;

  if (!cancelledCount) {
    return messages.operations.feedback.cancelAlreadyFinished;
  }

  return formatOperationText(messages.operations.feedback.cancelledDetail, {
    count: cancelledCount,
  });
}

function remoteOperationCancelWasApplied(
  payload: RemoteOperationCancelResult,
): boolean {
  return (
    payload.job?.status === "cancelled" ||
    payload.run?.status === "cancelled" ||
    payload.file?.status === "cancelled"
  );
}

function cancelUrlForOperation(
  operation: OperationActivityItem,
  token: string,
): string {
  const route = operationCancelRoute(operation);

  if (route === "upload") {
    if (!operation.uploadSessionId || !operation.uploadToken) {
      if (!operation.uploadSessionId) {
        throw new Error("upload_cancel_missing_session");
      }

      return withRemoteToken(
        `/api/uploads/${encodeURIComponent(
          operation.uploadSessionId,
        )}/files/${encodeURIComponent(operation.id)}/cancel`,
        token,
      );
    }

    return `/api/uploads/${encodeURIComponent(
      operation.uploadSessionId,
    )}/files/${encodeURIComponent(operation.id)}/cancel?uploadToken=${encodeURIComponent(
      operation.uploadToken,
    )}`;
  }

  if (route === "ai-video") {
    return withRemoteToken(`/api/ai-video/jobs/${operation.id}/cancel`, token);
  }

  if (route === "track-pregeneration") {
    return withRemoteToken(
      `/api/track-pregeneration/runs/${operation.id}/cancel`,
      token,
    );
  }

  if (route === "curator") {
    return withRemoteToken(`/api/curator/runs/${operation.id}/cancel`, token);
  }

  return withRemoteToken(`/api/event-mode/runs/${operation.id}/cancel`, token);
}

function withRemoteToken(path: string, token: string): string {
  return `${path}?token=${encodeURIComponent(token)}`;
}

function formatOperationText(
  template: string,
  values: Record<string, number | string>,
): string {
  return Object.entries(values).reduce(
    (current, [key, value]) => current.replace(`{${key}}`, String(value)),
    template,
  );
}

function payloadError(
  payload: { error?: string } | object,
): string | undefined {
  return "error" in payload && typeof payload.error === "string"
    ? payload.error
    : undefined;
}

function mergeUploadSessions(
  remoteSessions: UploadSessionStatus[],
  localSession: UploadSessionStatus | null,
): UploadSessionStatus[] {
  if (!localSession) {
    return remoteSessions;
  }

  const localFirst = remoteSessions.filter(
    (session) => session.id !== localSession.id,
  );
  return [localSession, ...localFirst];
}
