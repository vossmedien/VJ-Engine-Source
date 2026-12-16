import type { PlayerCommand } from "./playerState";
import type { TrackSourcesStatus } from "./trackSourceContracts";

type SchedulerTrackContext = Extract<
  PlayerCommand,
  { type: "set-track-context" }
>["context"];
type ActiveSchedulerTrackContext = Exclude<SchedulerTrackContext, null>;

export type TrackContextPollerOptions = {
  dispatch: (command: PlayerCommand) => unknown;
  fallbackCooldownMs?: number;
  intervalMs?: number;
  loadStatus: () => Promise<TrackSourcesStatus>;
  onContextChange?: (context: ActiveSchedulerTrackContext) => unknown;
  onContextsChange?: (contexts: TrackSourcesStatus["songContexts"]) => unknown;
  recognizeFallback?: () => Promise<unknown>;
};

export class TrackContextPoller {
  private readonly dispatch: (command: PlayerCommand) => unknown;
  private readonly fallbackCooldownMs: number;
  private readonly intervalMs: number;
  private readonly loadStatus: () => Promise<TrackSourcesStatus>;
  private readonly onContextChange?: (
    context: ActiveSchedulerTrackContext,
  ) => unknown;
  private readonly onContextsChange?: (
    contexts: TrackSourcesStatus["songContexts"],
  ) => unknown;
  private readonly recognizeFallback?: () => Promise<unknown>;
  private lastFallbackAttemptAt = 0;
  private lastContextId = "";
  private lastContextsKey = "";
  private refreshInFlight = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: TrackContextPollerOptions) {
    this.dispatch = options.dispatch;
    this.fallbackCooldownMs = options.fallbackCooldownMs ?? 120_000;
    this.intervalMs = options.intervalMs ?? 5_000;
    this.loadStatus = options.loadStatus;
    this.onContextChange = options.onContextChange;
    this.onContextsChange = options.onContextsChange;
    this.recognizeFallback = options.recognizeFallback;
  }

  start(): void {
    if (this.timer) {
      return;
    }

    void this.refreshOnce();
    this.timer = setInterval(() => {
      void this.refreshOnce();
    }, this.intervalMs);
  }

  stop(): void {
    if (!this.timer) {
      return;
    }

    clearInterval(this.timer);
    this.timer = null;
  }

  async refreshOnce(): Promise<void> {
    if (this.refreshInFlight) {
      return;
    }

    this.refreshInFlight = true;

    try {
      const status = await this.loadStatusWithFallback();
      const context = schedulerContextFromStatus(status);
      const contextsKey = trackContextsKey(status);
      const contextsChanged = contextsKey !== this.lastContextsKey;

      if (!context) {
        if (this.lastContextId) {
          this.lastContextId = "";
          this.dispatch({ type: "set-track-context", context: null });
        }
        if (contextsChanged) {
          this.lastContextsKey = contextsKey;
          await this.onContextsChange?.(status.songContexts);
        }
        return;
      }

      const contextChanged = context.id !== this.lastContextId;

      if (contextChanged) {
        this.lastContextId = context.id;
        this.dispatch({ type: "set-track-context", context });
        await this.onContextChange?.(context);
      }

      if (contextsChanged) {
        this.lastContextsKey = contextsKey;
        await this.onContextsChange?.(status.songContexts);
      }
    } catch {
      return;
    } finally {
      this.refreshInFlight = false;
    }
  }

  private async loadStatusWithFallback(): Promise<TrackSourcesStatus> {
    const status = await this.loadStatus();

    if (!this.shouldTryFallback(status)) {
      return status;
    }

    this.lastFallbackAttemptAt = Date.now();
    try {
      await this.recognizeFallback?.();
    } catch {
      return status;
    }

    return this.loadStatus();
  }

  private shouldTryFallback(status: TrackSourcesStatus): boolean {
    const cooldownElapsed =
      Date.now() - this.lastFallbackAttemptAt >= this.fallbackCooldownMs;
    const playbackSources = status.playbackSources ?? [];
    const hasAuthorityAnnotations = playbackSources.some((source) =>
      Object.prototype.hasOwnProperty.call(source, "authoritative"),
    );
    const hasLiveCurrent = Boolean(
      playbackSources.some((source) =>
        hasAuthorityAnnotations
          ? source.authoritative && source.currentTrack
          : source.currentTrack,
      ) || status.curatorLive.currentTrack,
    );
    const canRecognize = Boolean(
      status.shazamkit.configured && this.recognizeFallback,
    );

    return Boolean(
      canRecognize &&
      cooldownElapsed &&
      !hasLiveCurrent &&
      shouldRefreshAudibleTrack(status),
    );
  }
}

function trackContextsKey(status: TrackSourcesStatus): string {
  return JSON.stringify(
    status.songContexts.map((context) => ({
      artist: context.artist,
      contextSource: context.contextSource,
      contextSummary: stableContextSummary(context),
      genre: context.genre,
      id: context.id,
      lyricsSummary: stableLyricsSummary(context),
      position: context.position,
      providerId: context.providerId,
      source: context.source,
      title: context.title,
      trackId: context.trackId,
    })),
  );
}

function stableContextSummary(
  context: TrackSourcesStatus["songContexts"][number],
): string {
  return context.contextSource === "metadata" ||
    context.contextSource === "live"
    ? ""
    : context.contextSummary;
}

function stableLyricsSummary(
  context: TrackSourcesStatus["songContexts"][number],
): string {
  return context.contextSource === "lyrics-summary"
    ? context.lyricsSummary
    : "";
}

function shouldRefreshAudibleTrack(status: TrackSourcesStatus): boolean {
  return Boolean(
    !status.songContexts.some((context) =>
      isAudibleContextSource(context.source),
    ) ||
    status.shazamkitRecognizedTrack ||
    status.manualSetlist.tracks.length ||
    status.curatorLive.upcomingTracks.length,
  );
}

function schedulerContextFromStatus(
  status: TrackSourcesStatus,
): SchedulerTrackContext {
  const context = status.songContexts.find((candidate) =>
    isAudibleContextSource(candidate.source),
  );

  if (!context) {
    return null;
  }

  return {
    contextSource: context.contextSource,
    id: context.id,
    trackId: context.trackId,
    providerId: context.providerId,
    source: context.source,
    position: context.position,
    ...(context.artist ? { artist: context.artist } : {}),
    ...(context.bpm ? { bpm: context.bpm } : {}),
    ...(context.genre ? { genre: context.genre } : {}),
    ...(typeof context.durationMs === "number"
      ? { durationMs: context.durationMs }
      : {}),
    ...(typeof context.progressMs === "number"
      ? { progressMs: context.progressMs }
      : {}),
    ...(typeof context.isPlaying === "boolean"
      ? { isPlaying: context.isPlaying }
      : {}),
    ...(context.contextSummary
      ? { contextSummary: context.contextSummary }
      : {}),
    lyricsSummary: context.lyricsSummary,
    ...(context.searchTerm ? { searchTerm: context.searchTerm } : {}),
    title: context.title,
  };
}

function isAudibleContextSource(
  source: TrackSourcesStatus["songContexts"][number]["source"],
): boolean {
  return (
    source === "current" ||
    source === "recognized" ||
    source === "history" ||
    source === "setlist"
  );
}
