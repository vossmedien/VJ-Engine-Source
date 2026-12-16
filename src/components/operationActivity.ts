import type { Messages } from "../i18n";
import {
  autopilotContinuationStatusDetail,
  curatorSummaryDeliveredClipCount,
  curatorSummaryDetail,
  curatorSummaryDiagnosticParts,
} from "./operationFeedbackLogic";
import { providerDisplayLabel } from "./providerDisplayLabel";

export type OperationStatusKey = keyof Messages["operations"]["status"];
export type OperationActivityKind = "ai" | "autopilot" | "discovery" | "upload";
export type PendingOperationAction = "ai" | "aiMock" | "discovery" | "event";

export type OperationActivityItem = {
  createdAt: string;
  detail: string;
  id: string;
  kind: OperationActivityKind;
  operationType?:
    | "event-mode"
    | "set-autopilot"
    | "set-autopilot-continuation"
    | "track-pregeneration";
  progress?: number;
  status: OperationStatusKey;
  title: string;
  uploadSessionId?: string;
  uploadToken?: string;
};

type OperationActivityInput = {
  aiJobs: AiVideoJobStatus[];
  curatorRuns: CuratorRunStatus[];
  eventRuns: EventModeRunStatus[];
  messages: Messages;
  trackPregenerationRuns?: TrackPregenerationRunStatus[];
  uploadFiles?: UploadFileStatus[];
  uploadSession?: UploadSessionStatus | null;
  uploadSessions?: UploadSessionStatus[];
};
type PregenerationSourceStatus = NonNullable<
  | TrackPregenerationTaskStatus["curatorStatus"]
  | TrackPregenerationTaskStatus["eventStatus"]
>;

const PENDING_OPERATION_PREFIX = "pending-operation:";

export function buildOperationActivityItems({
  aiJobs,
  curatorRuns,
  eventRuns,
  messages,
  trackPregenerationRuns,
  uploadFiles,
  uploadSession,
  uploadSessions,
}: OperationActivityInput): OperationActivityItem[] {
  const childEventRunIds = trackPregenerationEventRunIds(
    trackPregenerationRuns,
  );

  return [
    ...curatorRuns
      .filter((run) => run.operationScope !== "track-pregeneration")
      .map((run) => buildCuratorItem(run, messages)),
    ...(trackPregenerationRuns ?? []).map((run) =>
      buildTrackPregenerationItem(run, messages),
    ),
    ...eventRuns
      .filter((run) => !childEventRunIds.has(run.id))
      .map((run) => buildEventItem(run, aiJobs, messages)),
    ...buildUploadItems(messages, {
      uploadFiles,
      uploadSession,
      uploadSessions,
    }),
    ...aiJobs
      .filter((job) => !job.eventRunId)
      .map((job) => buildAiItem(job, messages)),
  ].sort(
    (left, right) => dateValue(right.createdAt) - dateValue(left.createdAt),
  );
}

export function isActiveOperation(item: OperationActivityItem): boolean {
  return (
    item.status === "queued" ||
    item.status === "running" ||
    item.status === "uploading" ||
    item.status === "processing"
  );
}

export function buildPendingOperationActivityItem(
  action: PendingOperationAction,
  messages: Messages,
): OperationActivityItem {
  const kind = operationKindForPendingAction(action);

  return {
    createdAt: new Date().toISOString(),
    detail: messages.operations.pendingStartDetail,
    id: `${PENDING_OPERATION_PREFIX}${action}`,
    kind,
    status: "running",
    title: pendingOperationTitle(kind, messages),
  };
}

export function isPendingOperationActivityItem(
  item: OperationActivityItem,
): boolean {
  return item.id.startsWith(PENDING_OPERATION_PREFIX);
}

export function isActiveCuratorRun(run: CuratorRunStatus): boolean {
  return run.status === "running";
}

export function isActiveEventRun(run: EventModeRunStatus): boolean {
  return run.status === "queued" || run.status === "running";
}

export function isActiveTrackPregenerationRun(
  run: TrackPregenerationRunStatus,
): boolean {
  return run.status === "running";
}

export function isActiveManualAiJob(job: AiVideoJobStatus): boolean {
  return (
    !job.eventRunId && (job.status === "queued" || job.status === "running")
  );
}

export function trackPregenerationEventRunIds(
  runs: TrackPregenerationRunStatus[] | undefined,
): Set<string> {
  return new Set(
    (runs ?? []).flatMap((run) =>
      run.tasks
        .map((task) => task.eventRunId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
}

function buildCuratorItem(
  run: CuratorRunStatus,
  messages: Messages,
): OperationActivityItem {
  const isContinuation = run.operationScope === "set-autopilot-continuation";
  const isSetAutopilot = run.operationScope === "set-autopilot";
  const isAutopilot = isContinuation || isSetAutopilot;

  return {
    createdAt: run.createdAt,
    detail: curatorActivityDetail(run, messages),
    id: run.id,
    kind: isAutopilot ? "autopilot" : "discovery",
    operationType: isSetAutopilot
      ? "set-autopilot"
      : isContinuation
        ? "set-autopilot-continuation"
        : undefined,
    status: run.status,
    title: isContinuation
      ? messages.operations.autopilotContinuationTitle
      : isSetAutopilot
        ? messages.operations.tabAutopilot
        : messages.operations.tabDiscovery,
  };
}

function curatorActivityDetail(
  run: CuratorRunStatus,
  messages: Messages,
): string {
  if (run.operationScope === "set-autopilot-continuation") {
    return autopilotContinuationDetail(run, messages);
  }

  if (run.status === "completed") {
    return curatorSummaryDetail(messages, run.summary);
  }

  return (
    run.providers
      .map((providerId) => providerDisplayLabel(providerId, messages))
      .join(", ") || run.style
  );
}

function autopilotContinuationDetail(
  run: CuratorRunStatus,
  messages: Messages,
): string {
  const detail = autopilotContinuationStatusDetail(messages, run);

  return run.status === "completed" && run.summary
    ? `${detail} ${curatorSummaryDetail(messages, run.summary)}`
    : detail;
}

function operationKindForPendingAction(
  action: PendingOperationAction,
): OperationActivityKind {
  if (action === "ai" || action === "aiMock") {
    return "ai";
  }

  return action === "event" ? "autopilot" : "discovery";
}

function pendingOperationTitle(
  kind: OperationActivityKind,
  messages: Messages,
): string {
  if (kind === "ai") {
    return messages.operations.tabAi;
  }

  if (kind === "autopilot") {
    return messages.operations.tabAutopilot;
  }

  return messages.operations.tabDiscovery;
}

function buildEventItem(
  run: EventModeRunStatus,
  aiJobs: AiVideoJobStatus[],
  messages: Messages,
): OperationActivityItem {
  return {
    createdAt: run.createdAt,
    detail: eventProgressDetail(run, aiJobs, messages),
    id: run.id,
    kind: "autopilot",
    operationType: "event-mode",
    progress: eventProgressValue(run, aiJobs),
    status: run.status,
    title: messages.operations.tabAutopilot,
  };
}

function buildTrackPregenerationItem(
  run: TrackPregenerationRunStatus,
  messages: Messages,
): OperationActivityItem {
  return {
    createdAt: run.createdAt,
    detail: trackPregenerationProgressDetail(run, messages),
    id: run.id,
    kind: "autopilot",
    operationType: "track-pregeneration",
    progress: trackPregenerationProgressValue(run),
    status: run.status,
    title: messages.operations.tabAutopilot,
  };
}

function trackPregenerationProgressValue(
  run: TrackPregenerationRunStatus,
): number | undefined {
  const progress = trackPregenerationSourceProgress(run);

  if (!progress.total) {
    return undefined;
  }

  return Math.max(0, Math.min(1, progress.done / progress.total));
}

function trackPregenerationProgressDetail(
  run: TrackPregenerationRunStatus,
  messages: Messages,
): string {
  const parts = [
    discoveryProgressDetail(run.tasks, messages),
    sourceProgressDetail(
      messages.operations.autopilotAiClips,
      run.tasks.map((task) => task.eventStatus),
      messages,
    ),
  ].filter(Boolean);

  return parts.length
    ? parts.join(" · ")
    : trackPregenerationFallbackDetail(run, messages);
}

function discoveryProgressDetail(
  tasks: TrackPregenerationTaskStatus[],
  messages: Messages,
): string {
  return [
    sourceProgressDetail(
      messages.operations.autopilotDiscoveryClips,
      tasks.map((task) => task.curatorStatus),
      messages,
    ),
    discoveryDiagnosticsDetail(tasks),
  ]
    .filter(Boolean)
    .join(" · ");
}

function discoveryDiagnosticsDetail(
  tasks: TrackPregenerationTaskStatus[],
): string {
  const parts = tasks.flatMap((task) =>
    taskDiscoveryDiagnosticParts(task).map(
      (part) => `${taskTrackLabel(task)}: ${part}`,
    ),
  );

  if (!parts.length) {
    return "";
  }

  const visibleParts = parts.slice(0, 3);
  const hiddenCount = parts.length - visibleParts.length;
  const suffix = hiddenCount > 0 ? `, +${hiddenCount}` : "";

  return `Discovery: ${visibleParts.join(", ")}${suffix}`;
}

function taskDiscoveryDiagnosticParts(
  task: TrackPregenerationTaskStatus,
): string[] {
  const deliveredClipCount = curatorSummaryDeliveredClipCount(
    task.curatorSummary,
  );
  const parts = curatorSummaryDiagnosticParts(task.curatorSummary).slice(0, 2);

  if (deliveredClipCount <= 0) {
    return parts;
  }

  return [`${deliveredClipCount} ${clipLabel(deliveredClipCount)}`, ...parts];
}

function clipLabel(count: number): string {
  return count === 1 ? "Clip" : "Clips";
}

function taskTrackLabel(task: TrackPregenerationTaskStatus): string {
  const title =
    task.trackContext.title || task.trackContext.searchTerm || task.id;
  const normalizedTitle = title.replace(/\s+/g, " ").trim();

  return normalizedTitle.length > 24
    ? `${normalizedTitle.slice(0, 21)}...`
    : normalizedTitle;
}

function trackPregenerationSourceProgress(run: TrackPregenerationRunStatus): {
  done: number;
  total: number;
} {
  const statuses: PregenerationSourceStatus[] = run.tasks.flatMap((task) =>
    [task.curatorStatus, task.eventStatus].filter(isPregenerationSourceStatus),
  );

  return {
    done: statuses.filter((status) => status === "completed").length,
    total: statuses.length,
  };
}

function sourceProgressDetail(
  label: string,
  statuses: Array<PregenerationSourceStatus | undefined>,
  messages: Messages,
): string {
  const relevantStatuses = statuses.filter(
    (status): status is NonNullable<typeof status> => Boolean(status),
  );

  if (!relevantStatuses.length) {
    return "";
  }

  const done = relevantStatuses.filter(
    (status) => status === "completed",
  ).length;
  return `${label}: ${done}/${relevantStatuses.length} ${
    messages.operations.status.completed
  }`;
}

function isPregenerationSourceStatus(
  status:
    | TrackPregenerationTaskStatus["curatorStatus"]
    | TrackPregenerationTaskStatus["eventStatus"],
): status is PregenerationSourceStatus {
  return Boolean(status);
}

function trackPregenerationFallbackDetail(
  run: TrackPregenerationRunStatus,
  messages: Messages,
): string {
  return jobProgressDetail(messages, true, 0, run.tasks.length, 0);
}

function eventProgressValue(
  run: EventModeRunStatus,
  aiJobs: AiVideoJobStatus[],
): number | undefined {
  const eventJobs = aiJobs.filter((job) => job.eventRunId === run.id);
  const jobCount = run.jobIds.length || eventJobs.length;

  if (!jobCount || !eventJobs.length) {
    return undefined;
  }

  const doneCount = eventJobs.filter(
    (job) => job.status === "completed",
  ).length;
  return Math.max(0, Math.min(1, doneCount / jobCount));
}

function eventProgressDetail(
  run: EventModeRunStatus,
  aiJobs: AiVideoJobStatus[],
  messages: Messages,
): string {
  const eventJobs = aiJobs.filter((job) => job.eventRunId === run.id);
  const jobCount = run.jobIds.length || eventJobs.length;

  if (!jobCount) {
    return jobCostDetail(messages, run.mock, 0, run.estimatedCostUsd);
  }

  const doneCount = eventJobs.filter(
    (job) => job.status === "completed",
  ).length;

  if (eventJobs.length) {
    return jobProgressDetail(
      messages,
      run.mock,
      doneCount,
      jobCount,
      run.estimatedCostUsd,
    );
  }

  return jobCostDetail(messages, run.mock, jobCount, run.estimatedCostUsd);
}

function buildAiItem(
  job: AiVideoJobStatus,
  messages: Messages,
): OperationActivityItem {
  return {
    createdAt: job.createdAt,
    detail: secondsDetail(messages, job),
    id: job.id,
    kind: "ai",
    status: job.status,
    title: job.title ?? messages.operations.tabAi,
  };
}

function buildUploadItem(
  file: UploadFileStatus,
  messages: Messages,
  uploadSession?: UploadSessionStatus | null,
): OperationActivityItem {
  return {
    createdAt: file.createdAt,
    detail: file.name,
    id: file.id,
    kind: "upload",
    status: file.status,
    title: messages.operations.phoneUpload,
    uploadSessionId: uploadSession?.id,
    uploadToken: uploadSession?.uploadToken,
  };
}

function buildUploadItems(
  messages: Messages,
  input: Pick<
    OperationActivityInput,
    "uploadFiles" | "uploadSession" | "uploadSessions"
  >,
): OperationActivityItem[] {
  if (input.uploadSessions?.length) {
    return input.uploadSessions.flatMap((session) =>
      session.files.map((file) => buildUploadItem(file, messages, session)),
    );
  }

  return (input.uploadFiles ?? input.uploadSession?.files ?? []).map((file) =>
    buildUploadItem(file, messages, input.uploadSession),
  );
}

function jobCostDetail(
  messages: Messages,
  mock: boolean,
  count: number,
  cost: number,
): string {
  return formatActivityText(
    mock
      ? messages.operations.jobFreeDetail
      : messages.operations.jobCostDetail,
    { cost: cost.toFixed(2), count },
  );
}

function jobProgressDetail(
  messages: Messages,
  mock: boolean,
  done: number,
  count: number,
  cost: number,
): string {
  return formatActivityText(
    mock
      ? messages.operations.jobProgressFreeDetail
      : messages.operations.jobProgressDetail,
    { cost: cost.toFixed(2), count, done },
  );
}

function secondsDetail(messages: Messages, job: AiVideoJobStatus): string {
  return formatActivityText(
    job.mock
      ? messages.operations.secondsFreeDetail
      : messages.operations.secondsCostDetail,
    { cost: job.estimatedCostUsd.toFixed(2), seconds: job.seconds },
  );
}

function formatActivityText(
  template: string,
  values: Record<string, number | string>,
): string {
  return Object.entries(values).reduce(
    (current, [key, value]) => current.replace(`{${key}}`, String(value)),
    template,
  );
}

function dateValue(value: string): number {
  const timestamp = Date.parse(value);

  return Number.isFinite(timestamp) ? timestamp : 0;
}
