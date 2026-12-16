import type { EventModeRunRequest, EventModeRunStatus } from "./aiVideoJobs";
import { estimateAiVideoCostUsd } from "./aiVideoBudget";
import type { CuratorRunRequest, CuratorRunStatus } from "./curatorJobs";
import type {
  EventSetPreparationConfig,
  EventSetPreparationJob,
  EventSetPreparationTask,
} from "./eventSetDomain";
import { EventSetPreparationStore } from "./eventSetPreparationStore";

type ChildStatus = "queued" | "running" | "completed" | "error" | "cancelled";

export interface EventSetPreparationQueueOptions {
  store: EventSetPreparationStore;
  startDiscovery: (request: CuratorRunRequest) => CuratorRunStatus;
  getDiscovery: (id: string) => CuratorRunStatus | null;
  cancelDiscovery: (id: string) => CuratorRunStatus | null;
  startAi: (request: EventModeRunRequest) => EventModeRunStatus;
  getAi: (id: string) => EventModeRunStatus | null;
  cancelAi: (id: string) => EventModeRunStatus | null;
  onUpdate?: (job: EventSetPreparationJob) => void | Promise<void>;
  pollIntervalMs?: number;
  maxConcurrentTasks?: number;
}

export class EventSetPreparationQueue {
  private activeTasks = 0;
  private disposed = false;
  private pumping = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: EventSetPreparationQueueOptions) {
    options.store.recoverInterrupted();
    this.schedule();
  }

  start(input: {
    eventSetId: string;
    versionId: string;
    config?: Partial<EventSetPreparationConfig>;
  }): EventSetPreparationJob {
    const job = this.options.store.create(input);
    this.notify(job);
    this.schedule();
    return job;
  }

  list(): EventSetPreparationJob[] {
    return this.options.store.list();
  }

  get(jobId: string): EventSetPreparationJob | null {
    return this.options.store.get(jobId);
  }

  cancel(jobId: string): EventSetPreparationJob | null {
    const current = this.options.store.get(jobId);
    if (current) this.cancelChildren(current);
    const job = this.options.store.requestCancel(jobId);
    if (job) this.notify(job);
    return job;
  }

  discardEventSets(eventSetIds: string[]): void {
    const discarded = new Set(eventSetIds);
    for (const job of this.options.store.list(1_000)) {
      if (discarded.has(job.eventSetId)) this.cancelChildren(job);
    }
  }

  resume(jobId: string): EventSetPreparationJob {
    const job = this.options.store.resume(jobId);
    this.notify(job);
    this.schedule();
    return job;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delay = 0): void {
    if (this.disposed || this.pumping || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.drain();
    }, delay);
    if (typeof this.timer === "object" && "unref" in this.timer)
      this.timer.unref();
  }

  private async drain(): Promise<void> {
    if (this.disposed || this.pumping) return;
    this.pumping = true;
    try {
      while (!this.disposed && this.activeTasks < this.maxConcurrentTasks()) {
        const job = this.nextJob();
        if (!job) return;
        const task = this.options.store.claimNext(job.id);
        if (!task) {
          if (this.activeTasks > 0) return;
          const poolAttempt = this.options.store.claimPool(job.id);
          if (poolAttempt !== null) {
            this.activeTasks += 1;
            void this.runPool(job, poolAttempt);
            continue;
          }
          this.notify(this.options.store.finishJob(job.id));
          continue;
        }
        this.activeTasks += 1;
        void this.runTask(job, task);
      }
    } finally {
      this.pumping = false;
    }
  }

  private async runTask(
    job: EventSetPreparationJob,
    task: EventSetPreparationTask,
  ): Promise<void> {
    try {
      await this.processTask(job, task);
    } catch (error) {
      if (!this.disposed && !this.cancelled(job.id)) {
        this.options.store.finishTask(task.id, taskFailureCode(error));
        const updated = this.options.store.get(job.id);
        if (updated) this.notify(updated);
      }
    } finally {
      this.activeTasks = Math.max(0, this.activeTasks - 1);
      this.schedule();
    }
  }

  private async runPool(
    job: EventSetPreparationJob,
    attempt: number,
  ): Promise<void> {
    let errorCode: string | null = null;
    try {
      const run = this.options.startDiscovery(
        poolDiscoveryRequest(job, attempt),
      );
      this.options.store.attachPoolRun(job.id, run.id);
      const started = this.options.store.get(job.id);
      if (started) this.notify(started);
      const status = await this.waitForChild(job.id, run.id, "discovery");
      if (status !== "completed")
        errorCode = childError("POOL_DISCOVERY", status);
    } catch (error) {
      errorCode = taskFailureCode(error).replace(
        "PREPARATION_TASK",
        "PREPARATION_POOL",
      );
    } finally {
      if (!this.disposed && !this.cancelled(job.id)) {
        this.notify(this.options.store.finishPoolAttempt(job.id, errorCode));
      }
      this.activeTasks = Math.max(0, this.activeTasks - 1);
      this.schedule();
    }
  }

  private nextJob(): EventSetPreparationJob | undefined {
    return this.options.store
      .list(100)
      .filter((candidate) => candidate.status === "running")
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))[0];
  }

  private maxConcurrentTasks(): number {
    return Math.max(
      1,
      Math.min(4, Math.floor(this.options.maxConcurrentTasks ?? 1)),
    );
  }

  private async processTask(
    job: EventSetPreparationJob,
    task: EventSetPreparationTask,
  ): Promise<void> {
    let errorCode = await this.runDiscoveryForTask(job, task);
    if (this.disposed || this.cancelled(job.id)) return;
    const refreshed = this.options.store
      .refresh(job.id)
      ?.tasks.find((candidate) => candidate.id === task.id);
    errorCode = await this.runAiForTask(job, task, refreshed, errorCode);
    this.finishTask(job.id, task.id, errorCode);
  }

  private async runDiscoveryForTask(
    job: EventSetPreparationJob,
    task: EventSetPreparationTask,
  ): Promise<string | null> {
    if (!job.config.includeDiscovery || this.cancelled(job.id)) return null;
    const run = this.options.startDiscovery(discoveryRequest(job, task));
    this.options.store.attachRun(task.id, "discovery", run.id);
    const status = await this.waitForChild(job.id, run.id, "discovery");
    return status === "completed" ? null : childError("DISCOVERY", status);
  }

  private async runAiForTask(
    job: EventSetPreparationJob,
    task: EventSetPreparationTask,
    refreshed: EventSetPreparationTask | undefined,
    previousError: string | null,
  ): Promise<string | null> {
    if (!shouldRunAi(job, refreshed) || this.cancelled(job.id)) {
      return previousError;
    }
    const run = this.options.startAi(aiRequest(job, refreshed));
    this.options.store.attachRun(task.id, "ai", run.id);
    const status = await this.waitForChild(job.id, run.id, "ai");
    if (status === "completed") return previousError;
    const block = aiProviderBlock(this.options.getAi(run.id)?.error);
    if (block) this.options.store.markJobError(job.id, block);
    return childError("AI", status);
  }

  private finishTask(
    jobId: string,
    taskId: string,
    errorCode: string | null,
  ): void {
    if (this.disposed || this.cancelled(jobId)) return;
    this.options.store.finishTask(taskId, errorCode);
    const updated = this.options.store.get(jobId);
    if (updated) this.notify(updated);
  }

  private async waitForChild(
    jobId: string,
    runId: string,
    kind: "discovery" | "ai",
  ): Promise<ChildStatus | "missing"> {
    for (;;) {
      if (this.disposed || this.cancelled(jobId)) return "cancelled";
      const run =
        kind === "discovery"
          ? this.options.getDiscovery(runId)
          : this.options.getAi(runId);
      if (!run) return "missing";
      if (isTerminal(run.status)) return run.status;
      await sleep(this.options.pollIntervalMs ?? 1_000);
    }
  }

  private cancelled(jobId: string): boolean {
    const job = this.options.store.get(jobId);
    return !job || job.cancelRequested || job.status === "cancelled";
  }

  private cancelChildren(job: EventSetPreparationJob): void {
    if (job.poolRunId) this.options.cancelDiscovery(job.poolRunId);
    for (const task of job.tasks) {
      if (task.discoveryRunId)
        this.options.cancelDiscovery(task.discoveryRunId);
      if (task.aiRunId) this.options.cancelAi(task.aiRunId);
    }
  }

  private notify(job: EventSetPreparationJob): void {
    void Promise.resolve(this.options.onUpdate?.(job)).catch(() => undefined);
  }
}

function shouldRunAi(
  job: EventSetPreparationJob,
  task: EventSetPreparationTask | undefined,
): task is EventSetPreparationTask {
  return Boolean(
    task && task.linkedVisualCount < task.targetVisualCount && aiAllowed(job),
  );
}

const POOL_DISCOVERY_STYLES = [
  "joyful diverse friends dancing party footage",
  "bright festival crowd hands up footage",
  "colorful outdoor celebration dancing footage",
  "urban nightlife friends dancing footage",
  "summer beach party dancing footage",
  "retro dance floor crowd footage",
  "confetti celebration crowd motion footage",
  "happy people club dance floor footage",
  "daytime festival dancing people footage",
  "neon city nightlife crowd motion footage",
  "abstract colorful geometric motion footage",
  "nature city movement cinematic footage",
];

function poolDiscoveryRequest(
  job: EventSetPreparationJob,
  attempt: number,
): CuratorRunRequest {
  const targetCount = Math.max(
    1,
    Math.min(4, job.config.poolTarget - job.poolReady),
  );
  const style =
    POOL_DISCOVERY_STYLES[(attempt - 1) % POOL_DISCOVERY_STYLES.length];
  return {
    style: `${style} ${job.config.includeAi ? "cinematic" : "real"}`,
    providers: job.config.discoveryProviders,
    targetCount,
    maxDownloads: targetCount * 3,
    perQueryLimit: 10,
    minDurationSeconds: 4,
    maxDurationSeconds: 300,
    minQualityScore: Math.min(job.config.discoveryMinQualityScore, 0.45),
    rejectTags: [
      "static",
      "visualizer",
      "slideshow",
      "tutorial",
      "music-video",
      "watermark",
      "competition",
      "light-only",
      "off-theme",
    ],
    sourceMetadata: {
      operation_scope: "event-set-pool",
      operation_title: `Event set pool ${attempt}`,
      event_set_id: job.eventSetId,
      event_set_version_id: job.versionId,
      event_set_preparation_job_id: job.id,
      pool_attempt: attempt,
    },
  };
}

function discoveryRequest(
  job: EventSetPreparationJob,
  task: EventSetPreparationTask,
): CuratorRunRequest {
  const missing = Math.max(1, task.targetVisualCount - task.linkedVisualCount);
  return {
    style: discoveryStyle(job, task),
    providers: job.config.discoveryProviders,
    targetCount: missing,
    maxDownloads: Math.max(3, missing * 3),
    perQueryLimit: 8,
    minDurationSeconds: 4,
    maxDurationSeconds: 300,
    minQualityScore: job.config.discoveryMinQualityScore,
    rejectTags: [
      "static",
      "visualizer",
      "slideshow",
      "tutorial",
      "music-video",
      "watermark",
      "competition",
      "light-only",
      "off-theme",
    ],
    sourceMetadata: {
      operation_scope: "track-pregeneration",
      operation_title: `${task.artist} - ${task.title}`,
      event_set_id: job.eventSetId,
      event_set_version_id: job.versionId,
      event_set_preparation_job_id: job.id,
      track_links: [
        {
          canonicalTrackId: task.canonicalTrackId,
          artist: task.artist,
          title: task.title,
          source: "event-set",
          matchScore: 100,
        },
      ],
      track_context: { artist: task.artist, title: task.title },
      track_query_rotation: task.position * 3 + task.attempts,
      max_track_links_per_asset: 4,
      prefer_ready_library_asset: task.linkedVisualCount > 0,
    },
  };
}

function aiRequest(
  job: EventSetPreparationJob,
  task: EventSetPreparationTask,
): EventModeRunRequest {
  const independent = providerIndependentMetadata(task.metadataProvenance);
  return {
    presetIds: ["open"],
    targetCount: Math.max(
      1,
      Math.min(6, task.targetVisualCount - task.linkedVisualCount),
    ),
    seconds: 8,
    mock: false,
    confirmedCost: true,
    playNext: false,
    note: task.vjBrief,
    trackContext: {
      trackId: independent ? task.canonicalTrackId : undefined,
      contextSource: independent ? "metadata" : undefined,
      title: independent ? task.title : undefined,
      artist: independent ? task.artist : undefined,
    },
  };
}

function aiAllowed(job: EventSetPreparationJob): boolean {
  if (
    !job.config.includeAi ||
    !job.config.aiCostConfirmed ||
    job.config.aiBudgetUsd <= 0 ||
    job.errorCode?.startsWith("AI_PROVIDER_")
  ) {
    return false;
  }
  const usedRuns = job.tasks.filter((task) => task.aiRunId).length;
  return (usedRuns + 1) * estimateAiVideoCostUsd(8) <= job.config.aiBudgetUsd;
}

function providerIndependentMetadata(provenance: string[]): boolean {
  if (!provenance.length) return false;
  return provenance.every(
    (source) => !source.toLowerCase().includes("spotify"),
  );
}

function aiProviderBlock(error: string | undefined): string | null {
  const value = error?.toLowerCase() ?? "";
  if (/quota|resource.?exhausted|rate.?limit|\b429\b/u.test(value)) {
    return "AI_PROVIDER_QUOTA";
  }
  if (/budget|billing|spend|payment/u.test(value)) {
    return "AI_PROVIDER_BUDGET";
  }
  return null;
}

function discoveryStyle(
  job: EventSetPreparationJob,
  task: EventSetPreparationTask,
): string {
  const retryStyle =
    task.attempts === 2
      ? "cinematic dancing crowd motion footage"
      : task.attempts >= 3
        ? "abstract geometric nature urban movement footage"
        : `${task.title} ${task.artist}`;
  return [
    job.config.includeAi ? "cinematic" : "footage",
    retryStyle,
    task.vjBrief,
  ]
    .map((value) => value.trim())
    .filter(Boolean)
    .join(" ")
    .slice(0, 800);
}

function childError(prefix: string, status: ChildStatus | "missing"): string {
  return `${prefix}_${status.toUpperCase()}`.slice(0, 80);
}

function isTerminal(
  status: ChildStatus,
): status is "completed" | "error" | "cancelled" {
  return status === "completed" || status === "error" || status === "cancelled";
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function taskFailureCode(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  return `PREPARATION_TASK_${detail}`
    .replace(/[^A-Za-z0-9_:-]+/gu, "_")
    .slice(0, 80);
}
