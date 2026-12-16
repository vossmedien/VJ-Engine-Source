import {
  isActiveCuratorRun,
  isActiveEventRun,
  isActiveManualAiJob,
  isActiveTrackPregenerationRun,
  trackPregenerationEventRunIds,
  type OperationActivityItem,
} from "./operationActivity";

export type PendingOperationTracker = {
  aiJobIds: Set<string>;
  cancelled: boolean;
  curatorRunIds: Set<string>;
  eventRunIds: Set<string>;
  trackPregenerationRunIds: Set<string>;
};

export function createPendingOperationTracker(): PendingOperationTracker {
  return {
    aiJobIds: new Set(),
    cancelled: false,
    curatorRunIds: new Set(),
    eventRunIds: new Set(),
    trackPregenerationRunIds: new Set(),
  };
}

export function collectCancellationIds({
  aiJobs,
  curatorRuns,
  eventRuns,
  trackPregenerationRuns,
  tracker,
}: {
  aiJobs: AiVideoJobStatus[];
  curatorRuns: CuratorRunStatus[];
  eventRuns: EventModeRunStatus[];
  trackPregenerationRuns?: TrackPregenerationRunStatus[];
  tracker: PendingOperationTracker | null;
}): PendingOperationTracker {
  const ids = createPendingOperationTracker();
  const childEventRunIds = trackPregenerationEventRunIds(
    trackPregenerationRuns,
  );

  for (const run of curatorRuns.filter(isActiveCuratorRun)) {
    ids.curatorRunIds.add(run.id);
  }

  for (const job of aiJobs.filter(isActiveManualAiJob)) {
    ids.aiJobIds.add(job.id);
  }

  for (const run of eventRuns.filter(
    (eventRun) =>
      isActiveEventRun(eventRun) && !childEventRunIds.has(eventRun.id),
  )) {
    ids.eventRunIds.add(run.id);
  }

  for (const run of (trackPregenerationRuns ?? []).filter(
    isActiveTrackPregenerationRun,
  )) {
    ids.trackPregenerationRunIds.add(run.id);
  }

  for (const id of tracker?.curatorRunIds ?? []) {
    ids.curatorRunIds.add(id);
  }

  for (const id of tracker?.aiJobIds ?? []) {
    ids.aiJobIds.add(id);
  }

  for (const id of tracker?.eventRunIds ?? []) {
    ids.eventRunIds.add(id);
  }

  for (const id of tracker?.trackPregenerationRunIds ?? []) {
    ids.trackPregenerationRunIds.add(id);
  }

  return ids;
}

export function cancelStatusFromResult(result: unknown): string {
  const record = recordFromUnknown(result);

  if (!record) {
    return "";
  }

  return (
    statusFromRecord(record) ??
    statusFromRecord(record.run) ??
    statusFromRecord(record.job) ??
    statusFromRecord(record.file) ??
    ""
  );
}

export type OperationCancelRoute =
  "ai-video" | "curator" | "event-mode" | "track-pregeneration" | "upload";

export function operationCancelRoute(
  item: OperationActivityItem,
): OperationCancelRoute {
  if (item.kind === "upload") {
    return "upload";
  }

  if (item.kind === "ai") {
    return "ai-video";
  }

  if (item.operationType === "track-pregeneration") {
    return "track-pregeneration";
  }

  if (
    item.kind === "discovery" ||
    item.operationType === "set-autopilot" ||
    item.operationType === "set-autopilot-continuation"
  ) {
    return "curator";
  }

  return "event-mode";
}

function statusFromRecord(value: unknown): string | null {
  const record = recordFromUnknown(value);
  const status = record?.status;

  return typeof status === "string" ? status : null;
}

function recordFromUnknown(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export async function cancelUploadActivityItem(
  api: NonNullable<typeof window.vjEngine>,
  item: OperationActivityItem,
): Promise<{ status: string }> {
  if (!item.uploadSessionId || !item.uploadToken) {
    return { status: "" };
  }

  const session = await api.cancelUploadFile(
    item.uploadSessionId,
    item.uploadToken,
    item.id,
  );
  const status = session?.files.find((file) => file.id === item.id)?.status;

  return { status: status ?? "" };
}

export function mergeUploadSessions(
  sessions: UploadSessionStatus[],
  currentSession: UploadSessionStatus | null,
): UploadSessionStatus[] {
  if (!currentSession) {
    return sessions;
  }

  return [
    currentSession,
    ...sessions.filter((session) => session.id !== currentSession.id),
  ];
}
