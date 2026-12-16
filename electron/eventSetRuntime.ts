import {
  type EventSetCuratorApi,
  type EventSetLocalStore,
  type EventSetPreparationQueuePort,
  type EventSetRuntimePreparation,
  type EventSetRuntimeStatus,
} from "./eventSetApplicationContracts";
import type {
  EventSetPreparationStatus,
  EventSetPreparationUpdate,
  SpotifyLiveStatus,
} from "./eventSetContracts";
import type {
  EventSetPreparationConfig,
  EventSetPreparationJob,
  EventSetMode,
} from "./eventSetDomain";
import {
  compactPreparation,
  isStaleVersion,
  remainingTrackMs,
  runtimeTracks,
} from "./eventSetRuntimeStatus";

type PlaybackAction = "start-set" | "pause" | "resume" | "next" | "previous";

type EventSetRuntimeOptions = {
  client: EventSetCuratorApi;
  database: EventSetLocalStore;
  preparationQueue: EventSetPreparationQueuePort;
  appVersion: string;
  onStatus?: (status: EventSetRuntimeStatus) => void;
  onPreloadTrack?: (canonicalTrackId: string) => void;
  activePollMs?: number;
  idlePollMs?: number;
  random?: () => number;
};

export class EventSetRuntime {
  private live: SpotifyLiveStatus | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private polling = false;
  private stopped = true;
  private failures = 0;
  private error: string | null = null;
  private preparationSync: Promise<void> = Promise.resolve();
  private preparationSyncRunning = false;
  private pendingPreparationSync: EventSetPreparationJob | null = null;
  private cachedPreparation: EventSetPreparationJob | null = null;
  private cachedPreparationVersionId: string | null | undefined;
  constructor(private readonly options: EventSetRuntimeOptions) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedulePoll(0);
    this.emit();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.options.preparationQueue.dispose?.();
  }

  connectionUrl(locale: "de" | "en" = "de"): string {
    return this.options.client.connectionUrl(locale);
  }

  async completeConnection(
    callbackUrl: string,
  ): Promise<EventSetRuntimeStatus> {
    await this.options.client.completeConnection(callbackUrl);
    await this.sync();
    this.schedulePoll(0, true);
    return this.status();
  }

  async disconnect(): Promise<EventSetRuntimeStatus> {
    await this.options.client.disconnect();
    this.live = null;
    this.error = null;
    this.emit();
    return this.status();
  }

  async sync(): Promise<EventSetRuntimeStatus> {
    const remote = await this.options.client.listEventSets();
    for (const summary of remote.eventSets) {
      const etag = this.options.database.versionEtag(summary.versionId);
      let result = await this.options.client.getEventSet({
        eventSetId: summary.id,
        versionId: summary.versionId,
        etag: etag ?? undefined,
      });
      if (
        result.notModified &&
        !this.options.database.loadVersion(summary.versionId)
      ) {
        result = await this.options.client.getEventSet({
          eventSetId: summary.id,
          versionId: summary.versionId,
        });
      }
      if (result.version) {
        this.options.database.save(summary, result.version, result.etag);
      }
    }
    if (remote.nextCursor === null) {
      this.reconcilePublishedSets(
        remote.eventSets.map((summary) => summary.id),
      );
    }
    this.error = null;
    this.emit();
    return this.status();
  }

  activate(input: {
    eventSetId: string;
    versionId: string;
    mode?: EventSetMode;
  }): EventSetRuntimeStatus {
    this.options.database.activate(input);
    this.live = null;
    this.error = null;
    this.schedulePoll(0, true);
    this.preloadNext();
    this.emit();
    return this.status();
  }

  setMode(mode: EventSetMode): EventSetRuntimeStatus {
    if (
      mode === "spotify-live" &&
      !this.options.client.status().spotifyLiveEnabled
    ) {
      throw new Error("spotify_live_scope_not_granted");
    }
    this.options.database.setMode(mode);
    if (mode === "manual") this.live = null;
    this.schedulePoll(0, true);
    this.emit();
    return this.status();
  }

  manualStep(delta: -1 | 1): EventSetRuntimeStatus {
    const state = this.options.database.state();
    if (state.mode !== "manual") throw new Error("manual_mode_not_active");
    this.options.database.setManualPosition(state.manualPosition + delta);
    this.preloadNext();
    this.emit();
    return this.status();
  }

  async playback(action: PlaybackAction): Promise<EventSetRuntimeStatus> {
    const state = this.options.database.state();
    if (!state.activeEventSetId || !state.activeVersionId) {
      throw new Error("event_set_not_active");
    }
    if (action === "start-set") {
      await this.options.client.spotifyCommand({
        action,
        eventSetId: state.activeEventSetId,
        versionId: state.activeVersionId,
      });
      this.options.database.setMode("spotify-live");
    } else {
      await this.options.client.spotifyCommand({ action });
    }
    await this.pollSpotify();
    return this.status();
  }

  prepare(config?: Partial<EventSetPreparationConfig>): EventSetPreparationJob {
    const state = this.options.database.state();
    if (!state.activeEventSetId || !state.activeVersionId) {
      throw new Error("event_set_not_active");
    }
    const job = this.options.preparationQueue.start({
      eventSetId: state.activeEventSetId,
      versionId: state.activeVersionId,
      config,
    });
    this.preparationUpdated(job);
    return job;
  }

  cancelPreparation(jobId: string): EventSetPreparationJob | null {
    const job = this.options.preparationQueue.cancel(jobId);
    if (job) this.preparationUpdated(job);
    return job;
  }

  resumePreparation(jobId: string): EventSetPreparationJob {
    const job = this.options.preparationQueue.resume(jobId);
    this.preparationUpdated(job);
    return job;
  }

  preparationUpdated(job: EventSetPreparationJob): void {
    this.cachedPreparation = job;
    this.cachedPreparationVersionId = job.versionId;
    this.emit();
    if (!this.options.client.status().connected) return;
    this.pendingPreparationSync = job;
    if (this.preparationSyncRunning) return;
    this.preparationSyncRunning = true;
    this.preparationSync = this.drainPreparationSync();
  }

  async flushPreparationSync(): Promise<void> {
    await this.preparationSync;
  }
  status(): EventSetRuntimeStatus {
    const state = this.options.database.state();
    const version = state.activeVersionId
      ? this.options.database.loadVersion(state.activeVersionId)
      : null;
    const tracks = version?.tracks ?? [];
    const selectedTracks = runtimeTracks(
      state,
      tracks,
      this.live,
      this.options.database,
    );
    const latest = this.options.database
      .list()
      .find((set) => set.id === state.activeEventSetId);
    return {
      connection: this.options.client.status(),
      sets: this.options.database.list(),
      state,
      ...selectedTracks,
      preparation: this.preparationStatus(state.activeVersionId),
      staleVersion: isStaleVersion(state, latest),
      liveUpdatedAt: this.live?.sourceTimestamp ?? null,
      remainingTrackMs: remainingTrackMs(this.live),
      error: this.error,
      updatedAt: new Date().toISOString(),
    };
  }

  async pollNow(): Promise<EventSetRuntimeStatus> {
    await this.pollSpotify();
    return this.status();
  }

  private async pollSpotify(): Promise<void> {
    if (this.polling || !this.shouldPollSpotify()) return;
    this.polling = true;
    let delay: number | undefined;
    try {
      this.live = await this.options.client.spotifyLive();
      this.failures = 0;
      this.error = null;
      this.preloadNext();
      this.emit();
    } catch (error) {
      this.failures += 1;
      this.error = publicError(error);
      delay = retryDelay(
        error,
        this.failures,
        this.options.random?.() ?? Math.random(),
      );
      this.emit();
    } finally {
      this.polling = false;
      this.schedulePoll(delay);
    }
  }

  private reconcilePublishedSets(publishedIds: string[]): void {
    const removedIds =
      this.options.database.eventSetIdsMissingFrom(publishedIds);
    if (!removedIds.length) return;
    this.options.preparationQueue.discardEventSets(removedIds);
    this.options.database.removeEventSets(removedIds);
    this.live = null;
  }

  private shouldPollSpotify(): boolean {
    const state = this.options.database.state();
    return Boolean(
      !this.stopped &&
      state.mode === "spotify-live" &&
      state.activeVersionId &&
      this.options.client.status().spotifyLiveEnabled,
    );
  }

  private schedulePoll(delay?: number, replace = false): void {
    if (this.stopped) return;
    if (replace) this.clearPollTimer();
    if (this.timer && !replace) return;
    const milliseconds = pollDelay(
      delay,
      this.shouldPollSpotify(),
      this.options,
    );
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.shouldPollSpotify()) void this.pollSpotify();
      else this.schedulePoll();
    }, milliseconds);
    unrefTimer(this.timer);
  }

  private clearPollTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private preloadNext(): void {
    const next = this.status().next?.canonicalTrackId;
    if (next) this.options.onPreloadTrack?.(next);
  }

  private emit(): void {
    this.options.onStatus?.(this.status());
  }
  private async drainPreparationSync(): Promise<void> {
    while (this.pendingPreparationSync) {
      const job = this.pendingPreparationSync;
      this.pendingPreparationSync = null;
      try {
        await this.writePreparation(job);
        this.error = null;
      } catch (error) {
        this.error = publicError(error);
      }
      this.emit();
    }
    this.preparationSyncRunning = false;
  }

  private preparationStatus(
    versionId: string | null,
  ): EventSetRuntimePreparation | null {
    if (this.cachedPreparationVersionId !== versionId) {
      this.cachedPreparation = versionId
        ? (this.options.preparationQueue
            .list()
            .find((job) => job.versionId === versionId) ?? null)
        : null;
      this.cachedPreparationVersionId = versionId;
    }
    return compactPreparation(this.cachedPreparation);
  }

  private async writePreparation(job: EventSetPreparationJob): Promise<void> {
    const connection = this.options.client.status();
    const aggregate: EventSetPreparationUpdate = {
      versionId: job.versionId,
      deviceId: connection.deviceId,
      deviceName: connection.deviceName,
      appVersion: this.options.appVersion,
      revision: job.revision,
      status: job.status,
      readyTracks: job.readyTracks,
      totalTracks: job.totalTracks,
      poolReady: job.poolReady,
      poolTarget: job.config.poolTarget,
      offlineReady: job.offlineReady,
      errorCode: job.errorCode,
    };
    await this.options.client.updatePreparation(job.eventSetId, aggregate);
    for (let offset = 0; offset < job.tasks.length; offset += 100) {
      await this.options.client.updateTrackPreparations({
        eventSetId: job.eventSetId,
        versionId: job.versionId,
        deviceId: connection.deviceId,
        revision: job.revision,
        tracks: job.tasks.slice(offset, offset + 100).map((task) => ({
          trackId: task.eventSetTrackId,
          linkedVisualCount: task.linkedVisualCount,
          targetVisualCount: task.targetVisualCount,
          status: preparationTaskStatus(task.status),
          sourceKinds: publicPreparationSourceKinds(task.sourceKinds),
          errorCode: task.errorCode,
        })),
      });
    }
  }
}

function pollDelay(
  override: number | undefined,
  active: boolean,
  options: EventSetRuntimeOptions,
): number {
  if (override !== undefined) return override;
  return active
    ? (options.activePollMs ?? 2_000)
    : (options.idlePollMs ?? 10_000);
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if (typeof timer === "object" && "unref" in timer) timer.unref();
}

function retryDelay(error: unknown, failures: number, random: number): number {
  const curatorError = asCuratorError(error);
  if (curatorError?.retryAfterSeconds) {
    return curatorError.retryAfterSeconds * 1_000;
  }
  const base = Math.min(30_000, 1_000 * 2 ** Math.min(5, failures - 1));
  return Math.round(base * (0.8 + Math.max(0, Math.min(1, random)) * 0.4));
}

function preparationTaskStatus(
  status: EventSetPreparationJob["tasks"][number]["status"],
): EventSetPreparationStatus {
  return status === "queued" ? "not_started" : status;
}

function publicPreparationSourceKinds(sources: string[]): string[] {
  const result = new Set<string>();
  for (const source of sources) {
    const normalized = source.trim().toLowerCase();
    if (normalized.includes("library-fallback")) result.add("library");
    const base = normalized.split(":", 1)[0];
    if (base === "local-folder" || base === "local") result.add("local");
    else if (
      base === "library" ||
      base === "youtube" ||
      base === "pexels" ||
      base === "pixabay" ||
      base === "upload" ||
      base === "pool" ||
      base === "ai-google"
    ) {
      result.add(base);
    }
  }
  return [...result];
}

function publicError(error: unknown): string {
  const curatorError = asCuratorError(error);
  if (curatorError) return curatorError.code;
  return error instanceof Error
    ? error.message.slice(0, 200)
    : "event_set_runtime_error";
}

function asCuratorError(
  error: unknown,
): { code: string; retryAfterSeconds?: number } | null {
  if (!(error instanceof Error)) return null;
  const candidate = error as Error & {
    code?: unknown;
    retryAfterSeconds?: unknown;
  };
  if (typeof candidate.code !== "string") return null;
  return {
    code: candidate.code,
    ...(typeof candidate.retryAfterSeconds === "number"
      ? { retryAfterSeconds: candidate.retryAfterSeconds }
      : {}),
  };
}
