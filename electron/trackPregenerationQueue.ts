import crypto from "node:crypto";
import type {
  EventModePresetId,
  EventModeRunRequest,
  EventModeRunStatus,
} from "./aiVideoJobs";
import type { CuratorRunRequest, CuratorRunStatus } from "./curatorJobs";
import type { TrackSourcesStatus } from "./trackSourceContracts";
import type { TrackSongContext } from "./trackSourceContracts";
import { enrichTrackSongContextsWithWebMetadata } from "./songContextWebMetadata";
import {
  activeRunKey,
  clampMaxTracks,
  curatorRequest,
  eventRunRequest,
  runAssetIdsBeforeTask,
  shouldIncludeDiscovery,
  shouldSupersedeRunning,
} from "./trackPregenerationRequests";
import type { TrackPregenerationPersistence } from "./trackPregenerationStore";

export type TrackPregenerationRunRequest = {
  maxTracks?: number;
  includeDiscovery?: boolean;
  includeAi?: boolean;
  useWebMetadata?: boolean;
  discoveryProviders?: string[];
  discoveryTargetCount?: number;
  discoveryMaxDownloads?: number;
  discoveryPerQueryLimit?: number;
  discoveryMinDurationSeconds?: number;
  discoveryMaxDurationSeconds?: number;
  discoveryMinQualityScore?: number;
  discoveryRejectTags?: string[];
  aiPresetIds?: EventModePresetId[];
  aiSeconds?: number;
  mock?: boolean;
  confirmedCost?: boolean;
  supersedeRunning?: boolean;
};

export type TrackPregenerationTaskStatus = {
  id: string;
  trackContext: TrackSongContext;
  curatorAssetIds?: string[];
  eventAssetIds?: string[];
  curatorRunId?: string;
  curatorSummary?: unknown;
  curatorStatus?: TrackPregenerationDiscoveryStatus;
  eventJobIds?: string[];
  eventRunId?: string;
  eventStatus?: EventModeRunStatus["status"];
};

export type TrackPregenerationDiscoveryStatus =
  CuratorRunStatus["status"] | "queued";

export type TrackPregenerationRunStatus = {
  id: string;
  status: "running" | "completed" | "error" | "cancelled";
  createdAt: string;
  completedAt?: string;
  tasks: TrackPregenerationTaskStatus[];
  error?: string;
};

export type TrackPregenerationSource = "curator" | "event";

type TrackPregenerationQueueOptions = {
  getTrackProviderStatus: () => Promise<TrackSourcesStatus>;
  startCuratorRun: (request: CuratorRunRequest) => CuratorRunStatus;
  getCuratorRun: (id: string) => CuratorRunStatus | null;
  cancelCuratorRun: (id: string) => CuratorRunStatus | null;
  startEventModeRun: (request: EventModeRunRequest) => EventModeRunStatus;
  getEventModeRun: (id: string) => EventModeRunStatus | null;
  cancelEventModeRun: (id: string) => EventModeRunStatus | null;
  onTaskSourceCompleted?: (event: {
    run: TrackPregenerationRunStatus;
    task: TrackPregenerationTaskStatus;
    source: TrackPregenerationSource;
  }) => void;
  onRunSettled?: (run: TrackPregenerationRunStatus) => void;
  pollIntervalMs?: number;
  shouldPauseDiscovery?: () => boolean;
  store?: TrackPregenerationPersistence;
};

export class TrackPregenerationQueue {
  private readonly runs = new Map<string, TrackPregenerationRunStatus>();
  private readonly notifiedRunIds = new Set<string>();
  private readonly notifiedTaskSourceKeys = new Set<string>();
  private readonly pollTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly runKeys = new Map<string, string>();
  private readonly runRequests = new Map<
    string,
    TrackPregenerationRunRequest
  >();

  constructor(private readonly options: TrackPregenerationQueueOptions) {
    this.restorePersistedRuns();
  }

  async start(
    request: TrackPregenerationRunRequest = {},
  ): Promise<TrackPregenerationRunStatus> {
    const status = await this.options.getTrackProviderStatus();
    const rawContexts = status.songContexts.slice(
      0,
      clampMaxTracks(request.maxTracks),
    );
    const contexts = await enrichTrackSongContextsWithWebMetadata(rawContexts, {
      enabled: request.useWebMetadata,
    });
    const runKey = contexts.length ? activeRunKey(contexts, request) : "";
    const activeRun = runKey ? this.findActiveRunByKey(runKey) : null;

    if (activeRun) {
      return activeRun;
    }

    if (shouldSupersedeRunning(request)) {
      this.cancelSupersededRuns();
    }

    const run: TrackPregenerationRunStatus = {
      id: `trackpre_${crypto.randomUUID().replaceAll("-", "")}`,
      status: contexts.length ? "running" : "error",
      createdAt: new Date().toISOString(),
      tasks: [],
      error: contexts.length ? undefined : "No track context available.",
    };

    contexts.forEach((context) => {
      run.tasks.push(this.startTask(context, request));
    });

    this.runRequests.set(run.id, request);
    if (runKey) {
      this.runKeys.set(run.id, runKey);
    }
    this.setRun(run);
    const hydrated = this.hydrate(run);

    if (hydrated.status === "running") {
      this.scheduleHydration(hydrated.id);
    }

    return hydrated;
  }

  list(): TrackPregenerationRunStatus[] {
    return [...this.runs.values()]
      .map((run) => this.hydrate(run))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  get(id: string): TrackPregenerationRunStatus | null {
    const run = this.runs.get(id);

    return run ? this.hydrate(run) : null;
  }

  cancel(id: string): TrackPregenerationRunStatus | null {
    const run = this.runs.get(id);

    if (!run || run.status !== "running") {
      return run ?? null;
    }

    return this.cancelRunningRun(run, "Track pregeneration was cancelled.", {
      startNextQueued: true,
    });
  }

  cancelRunning(reason = "Track pregeneration was paused."): void {
    for (const run of this.runs.values()) {
      if (run.status !== "running") {
        continue;
      }

      this.cancelRunningRun(run, reason, { startNextQueued: false });
    }
  }

  private cancelRunningRun(
    run: TrackPregenerationRunStatus,
    error: string,
    options: { startNextQueued: boolean },
  ): TrackPregenerationRunStatus {
    for (const task of run.tasks) {
      if (task.curatorRunId) {
        this.options.cancelCuratorRun(task.curatorRunId);
      }

      if (task.eventRunId) {
        this.options.cancelEventModeRun(task.eventRunId);
      }
    }

    const cancelled = {
      ...run,
      tasks: run.tasks.map(cancelPendingTaskSources),
      status: "cancelled" as const,
      completedAt: new Date().toISOString(),
      error,
    };
    this.setRun(cancelled);
    this.clearHydrationTimer(run.id);

    if (options.startNextQueued) {
      this.startNextQueuedCurator();
    }

    return cancelled;
  }

  private cancelSupersededRuns(): void {
    for (const run of this.runs.values()) {
      if (run.status !== "running") {
        continue;
      }

      this.cancelRunningRun(
        run,
        "Superseded by a newer track pregeneration run.",
        { startNextQueued: false },
      );
    }
  }

  private startTask(
    trackContext: TrackSongContext,
    request: TrackPregenerationRunRequest,
  ): TrackPregenerationTaskStatus {
    const includeDiscovery = shouldIncludeDiscovery(request);
    const eventRun = request.includeAi
      ? this.options.startEventModeRun(eventRunRequest(trackContext, request))
      : null;

    return {
      id: `task_${crypto.randomUUID().replaceAll("-", "")}`,
      trackContext,
      curatorStatus: includeDiscovery ? "queued" : undefined,
      eventRunId: eventRun?.id,
      eventStatus: eventRun?.status,
    };
  }

  private hydrate(
    run: TrackPregenerationRunStatus,
  ): TrackPregenerationRunStatus {
    if (run.status !== "running") {
      return run;
    }

    const hydratedRun = {
      ...run,
      tasks: run.tasks.map((task) => this.hydrateTask(task)),
    };
    this.setRun(hydratedRun);
    this.startNextQueuedCurator();
    const currentRun = this.runs.get(run.id) ?? hydratedRun;
    const childStatuses = currentRun.tasks.flatMap(taskChildStatuses);

    for (const task of currentRun.tasks) {
      this.notifyTaskSourceCompleted(currentRun, task);
    }

    if (
      childStatuses.some(
        (status) => status === "running" || status === "queued",
      )
    ) {
      this.scheduleHydration(run.id);
      return currentRun;
    }

    const next = {
      ...currentRun,
      status: currentRun.tasks.every(taskHasSuccessfulSource)
        ? ("completed" as const)
        : ("error" as const),
      completedAt: new Date().toISOString(),
    };
    this.setRun(next);
    this.clearHydrationTimer(run.id);
    this.notifyRunSettled(next);
    return next;
  }

  private hydrateTask(
    task: TrackPregenerationTaskStatus,
  ): TrackPregenerationTaskStatus {
    const curatorRun = task.curatorRunId
      ? this.options.getCuratorRun(task.curatorRunId)
      : null;
    const eventRun = task.eventRunId
      ? this.options.getEventModeRun(task.eventRunId)
      : null;

    const curatorRestarted = Boolean(
      task.curatorRunId && !curatorRun && task.curatorStatus === "running",
    );
    const eventMissing = Boolean(
      task.eventRunId && !eventRun && isPendingTaskStatus(task.eventStatus),
    );
    return {
      ...task,
      curatorAssetIds: curatorRun
        ? curatorAssetIdsFromSummary(curatorRun.summary)
        : task.curatorAssetIds,
      curatorSummary: curatorRun?.summary ?? task.curatorSummary,
      curatorRunId: curatorRestarted ? undefined : task.curatorRunId,
      curatorStatus:
        curatorRun?.status ??
        (curatorRestarted ? "queued" : task.curatorStatus),
      eventAssetIds: eventRun?.assetIds ?? task.eventAssetIds,
      eventJobIds: eventRun?.jobIds ?? task.eventJobIds,
      eventStatus:
        eventRun?.status ?? (eventMissing ? "error" : task.eventStatus),
    };
  }

  private scheduleHydration(runId: string): void {
    if (this.pollTimers.has(runId)) {
      return;
    }

    const timer = setTimeout(() => {
      this.pollTimers.delete(runId);
      const run = this.runs.get(runId);

      if (run?.status === "running") {
        this.hydrate(run);
      }
    }, this.options.pollIntervalMs ?? 3_000);

    if (typeof timer === "object" && "unref" in timer) {
      timer.unref();
    }

    this.pollTimers.set(runId, timer);
  }

  private startNextQueuedCurator(): void {
    if (this.options.shouldPauseDiscovery?.()) {
      return;
    }

    if (this.hasRunningCurator()) {
      return;
    }

    const next = this.findNextQueuedCuratorTask();

    if (!next) {
      return;
    }

    const curatorRun = this.options.startCuratorRun(
      curatorRequest(
        next.task.trackContext,
        next.request,
        runAssetIdsBeforeTask(next.run, next.taskIndex),
        next.run.id,
      ),
    );
    const tasks = [...next.run.tasks];
    tasks[next.taskIndex] = {
      ...next.task,
      curatorRunId: curatorRun.id,
      curatorStatus: curatorRun.status,
    };
    this.setRun({ ...next.run, tasks });
    this.scheduleHydration(next.run.id);
  }

  private hasRunningCurator(): boolean {
    return [...this.runs.values()].some(
      (run) =>
        run.status === "running" &&
        run.tasks.some((task) => task.curatorStatus === "running"),
    );
  }

  private findNextQueuedCuratorTask(): {
    request: TrackPregenerationRunRequest;
    run: TrackPregenerationRunStatus;
    task: TrackPregenerationTaskStatus;
    taskIndex: number;
  } | null {
    const runningRuns = [...this.runs.values()]
      .filter((run) => run.status === "running")
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));

    for (const run of runningRuns) {
      const request = this.runRequests.get(run.id);

      if (!request || !shouldIncludeDiscovery(request)) {
        continue;
      }

      const taskIndex = run.tasks.findIndex(
        (task) => task.curatorStatus === "queued" && !task.curatorRunId,
      );

      if (taskIndex >= 0) {
        return {
          request,
          run,
          task: run.tasks[taskIndex],
          taskIndex,
        };
      }
    }

    return null;
  }

  private clearHydrationTimer(runId: string): void {
    const timer = this.pollTimers.get(runId);

    if (!timer) {
      return;
    }

    clearTimeout(timer);
    this.pollTimers.delete(runId);
  }

  private notifyRunSettled(run: TrackPregenerationRunStatus): void {
    if (this.notifiedRunIds.has(run.id)) {
      return;
    }

    this.notifiedRunIds.add(run.id);
    this.options.onRunSettled?.(run);
  }

  private notifyTaskSourceCompleted(
    run: TrackPregenerationRunStatus,
    task: TrackPregenerationTaskStatus,
  ): void {
    const completedSources: TrackPregenerationSource[] = [];

    if (task.curatorStatus === "completed") {
      completedSources.push("curator");
    }

    if (task.eventStatus === "completed") {
      completedSources.push("event");
    }

    for (const source of completedSources) {
      const key = `${run.id}:${task.id}:${source}`;

      if (this.notifiedTaskSourceKeys.has(key)) {
        continue;
      }

      this.notifiedTaskSourceKeys.add(key);
      this.options.onTaskSourceCompleted?.({ run, task, source });
    }
  }

  private findActiveRunByKey(key: string): TrackPregenerationRunStatus | null {
    for (const run of this.runs.values()) {
      if (this.runKeys.get(run.id) !== key) {
        continue;
      }

      const hydrated = this.hydrate(run);

      if (hydrated.status === "running") {
        return hydrated;
      }
    }

    return null;
  }

  private setRun(run: TrackPregenerationRunStatus): void {
    this.runs.set(run.id, run);
    this.options.store?.save({
      run,
      request: this.runRequests.get(run.id) ?? {},
      runKey: this.runKeys.get(run.id) ?? "",
    });
  }

  private restorePersistedRuns(): void {
    for (const entry of this.options.store?.list() ?? []) {
      this.runs.set(entry.run.id, entry.run);
      this.runRequests.set(entry.run.id, entry.request);
      if (entry.runKey) this.runKeys.set(entry.run.id, entry.runKey);
      if (entry.run.status === "running") {
        this.scheduleHydration(entry.run.id);
      }
    }
  }
}

type TrackPregenerationChildStatus =
  TrackPregenerationDiscoveryStatus | EventModeRunStatus["status"];

function taskChildStatuses(
  task: TrackPregenerationTaskStatus,
): TrackPregenerationChildStatus[] {
  return [task.curatorStatus, task.eventStatus].filter(
    (status): status is TrackPregenerationChildStatus => Boolean(status),
  );
}

function taskHasSuccessfulSource(task: TrackPregenerationTaskStatus): boolean {
  return taskChildStatuses(task).some((status) => status === "completed");
}

function cancelPendingTaskSources(
  task: TrackPregenerationTaskStatus,
): TrackPregenerationTaskStatus {
  return {
    ...task,
    curatorStatus: isPendingTaskStatus(task.curatorStatus)
      ? "cancelled"
      : task.curatorStatus,
    eventStatus: isPendingTaskStatus(task.eventStatus)
      ? "cancelled"
      : task.eventStatus,
  };
}

function isPendingTaskStatus(
  status: TrackPregenerationChildStatus | undefined,
): boolean {
  return status === "queued" || status === "running";
}

function curatorAssetIdsFromSummary(summary: unknown): string[] | undefined {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) {
    return undefined;
  }

  const assetIds = (summary as { ready_asset_ids?: unknown }).ready_asset_ids;

  if (!Array.isArray(assetIds)) {
    return undefined;
  }

  const cleanIds = [
    ...new Set(
      assetIds.map((assetId) => String(assetId ?? "").trim()).filter(Boolean),
    ),
  ];

  return cleanIds.length ? cleanIds : undefined;
}
