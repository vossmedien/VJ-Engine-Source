import { ManualSetlistProvider } from "./manualSetlistProvider";
import { SpotifyDesktopSource } from "./spotifyDesktopSource";
import { createDjLiveSources } from "./djLiveSources";
import { createFilePlanSources } from "./djFilePlanSource";
import { createGenericDjSources } from "./genericDjSources";
import { DjSourceSettings } from "./djSourceSettings";
import {
  resolveSourceSelection,
  TrackSourceAuthority,
  type TrackSourceSelection,
} from "./trackSourceSelection";
import { readDjTrackPlanFile } from "./djTrackPlanFileImport";
import {
  recognizeShazamKitOnce,
  shazamKitProviderStatus,
  type ShazamKitRecognizedTrack,
} from "./shazamKitProvider";
import { buildTrackSongContexts } from "./songContextWorker";
import { enrichTrackSongContextsWithLyrics } from "./songContextLyricsProvider";
import { buildTrackVisualPlan } from "./trackVisualPlan";
import type { MediaClip } from "./playerState";
import type {
  CuratorLiveSourceStatus,
  EventSetStatusSource,
  PlaybackTrackSource,
  PlaybackTrackSourceStatus,
  ShazamTrackRecognitionResult,
  TrackSourcesStatus,
  TrackTimelineItem,
} from "./trackSourceContracts";

type SourceRuntime = {
  activeRequested: boolean;
  consecutiveFailures: number;
  lastFailureAt?: string;
  lastSnapshot?: PlaybackTrackSourceStatus;
  lastSuccessAt?: string;
  pollLatencyMs: number;
  retryAtMs: number;
};

export class TrackSourceCoordinator {
  private readonly manual: ManualSetlistProvider;
  private readonly playbackSources: PlaybackTrackSource[];
  private readonly sourceRuntime = new Map<string, SourceRuntime>();
  private readonly sourceSettings: DjSourceSettings;
  private readonly sourceAuthority = new TrackSourceAuthority();
  private recognized: TrackTimelineItem | null = null;

  constructor(
    private readonly options: {
      runtimeRoot: string;
      eventSetStatus: EventSetStatusSource;
      onPlaybackSources?: (sources: PlaybackTrackSourceStatus[]) => void;
      onWarmVisualChanged?: (assetId: string | null) => void;
      playbackSources?: PlaybackTrackSource[];
      suppressPlaylistSources?: () => boolean;
      getLibraryClips?: () => MediaClip[];
      getRecentPlayback?: () => {
        assetIds: string[];
        clipIds: string[];
      };
      networkEnrichmentEnabled?: () => boolean;
      statusTimeoutMs?: number;
      now?: () => number;
      authorityGraceMs?: number;
    },
  ) {
    this.manual = new ManualSetlistProvider(options.runtimeRoot);
    this.sourceSettings = new DjSourceSettings(options.runtimeRoot);
    this.playbackSources = options.playbackSources ?? [
      ...(process.env.VJ_ENGINE_SPOTIFY_DESKTOP === "0"
        ? []
        : [new SpotifyDesktopSource()]),
      ...createDjLiveSources(),
      ...createFilePlanSources(),
      ...createGenericDjSources(),
    ];
  }

  async status(): Promise<TrackSourcesStatus> {
    const manualSetlist = this.manual.status();
    const { playbackSources, sourceSelection, suppressDesktopPlayback } =
      await this.selectedPlaybackSources();
    this.options.onPlaybackSources?.(playbackSources);
    const curatorLive = curatorSource(this.options.eventSetStatus());
    const songContexts = await enrichTrackSongContextsWithLyrics(
      buildTrackSongContexts({
        fallbackTrack: this.recognized,
        liveSource: suppressDesktopPlayback
          ? withoutCuratorTracks(curatorLive)
          : curatorLive,
        manualSetlist,
        playbackSources,
      }),
      {
        blocking: false,
        enabled: this.options.networkEnrichmentEnabled?.() ?? true,
      },
    );
    const recentPlayback = this.options.getRecentPlayback?.() ?? {
      assetIds: [],
      clipIds: [],
    };
    const visualPlan = buildTrackVisualPlan({
      clips: this.options.getLibraryClips?.() ?? [],
      contexts: songContexts,
      recentAssetIds: recentPlayback.assetIds,
      recentClipIds: recentPlayback.clipIds,
      now: () => this.now(),
    });
    this.options.onWarmVisualChanged?.(visualPlan.warmAssetId ?? null);
    return {
      curatorLive,
      manualSetlist,
      playbackSources,
      selection: sourceSelection,
      songContexts,
      visualPlan,
      shazamkit: shazamKitProviderStatus(),
      shazamkitRecognizedTrack: this.recognized,
    };
  }

  private async selectedPlaybackSources(): Promise<{
    playbackSources: PlaybackTrackSourceStatus[];
    sourceSelection: TrackSourceSelection;
    suppressDesktopPlayback: boolean;
  }> {
    const sourceSnapshots = await Promise.all(
      this.playbackSources.map((source, index) =>
        this.readPlaybackSource(source, index),
      ),
    );
    const settings = this.sourceSettings.read();
    const suppressDesktopPlayback =
      this.options.suppressPlaylistSources?.() === true;
    const selectableSnapshots = suppressDesktopPlayback
      ? sourceSnapshots.filter((source) => source.id !== "spotify-desktop")
      : sourceSnapshots;
    const sourceSelection = this.sourceAuthority.stabilize(
      resolveSourceSelection(selectableSnapshots, settings),
      selectableSnapshots,
      settings.mode,
      this.now(),
      this.options.authorityGraceMs,
    );
    await Promise.all(
      this.playbackSources.map((source, index) =>
        this.setPlaybackSourceActive(
          source,
          sourceSnapshots[index]?.id ?? source.id ?? `source-${index}`,
          (!suppressDesktopPlayback ||
            sourceSnapshots[index]?.id !== "spotify-desktop") &&
            sourceSnapshots[index]?.id ===
              sourceSelection.authoritativeSourceId,
        ),
      ),
    );
    const authoritativeIndex = sourceSnapshots.findIndex(
      (source) => source.id === sourceSelection.authoritativeSourceId,
    );
    if (authoritativeIndex >= 0) {
      sourceSnapshots[authoritativeIndex] = await this.readPlaybackSource(
        this.playbackSources[authoritativeIndex],
        authoritativeIndex,
      );
    }
    return {
      playbackSources: sourceSnapshots.map((source) =>
        this.decoratePlaybackSource(source, {
          authoritative: source.id === sourceSelection.authoritativeSourceId,
          selected:
            settings.mode === "manual" &&
            source.id === settings.selectedSourceId,
        }),
      ),
      sourceSelection,
      suppressDesktopPlayback,
    };
  }

  async prepareVisualPlan() {
    return (await this.status()).visualPlan!;
  }

  async dispose(): Promise<void> {
    await Promise.allSettled(
      this.playbackSources.map(async (source) => {
        await withTimeout(
          Promise.resolve(source.setActive?.(false)),
          this.options.statusTimeoutMs ?? 1_500,
          "track_source_stop_timeout",
        );
        await withTimeout(
          Promise.resolve(source.dispose?.()),
          this.options.statusTimeoutMs ?? 1_500,
          "track_source_dispose_timeout",
        );
      }),
    );
  }

  async importSetlist(payload: unknown) {
    return this.manual.importText(payload);
  }

  importSetlistFile(filePath: string) {
    const plan = readDjTrackPlanFile(filePath);
    const result = this.manual.replaceTracks(plan.tracks, plan.sourceLabel);
    return result.ok
      ? {
          ...result,
          fileName: plan.fileName,
          format: plan.format,
          sourceLabel: plan.sourceLabel,
        }
      : result;
  }

  setSourceSelection(payload: unknown) {
    const settings = this.sourceSettings.update(
      payload,
      this.playbackSources
        .map((source) => source.id)
        .filter((id): id is string => Boolean(id)),
    );
    if (settings.mode === "auto") {
      this.sourceAuthority.reset();
    }
    return { ok: true, settings };
  }

  clearSetlist() {
    return this.manual.clear();
  }

  setActiveSetlistTrack(payload: unknown) {
    return this.manual.setActiveTrack(payload);
  }

  async recognizeWithShazamKit(): Promise<ShazamTrackRecognitionResult> {
    const result = await recognizeShazamKitOnce();
    if (!result.ok) return result;
    const track = shazamTrack(result.track);
    this.recognized = track;
    return { ok: true, track };
  }

  private async readPlaybackSource(
    source: PlaybackTrackSource,
    index: number,
  ): Promise<PlaybackTrackSourceStatus> {
    const fallbackId = source.id ?? `source-${index}`;
    const startedAt = Date.now();
    try {
      const snapshot = await withTimeout(
        source.status(),
        this.options.statusTimeoutMs ?? 1_500,
        "track_source_status_timeout",
      );
      const runtime = this.runtimeFor(snapshot.id || fallbackId);
      runtime.pollLatencyMs = Math.max(0, Date.now() - startedAt);
      runtime.lastSnapshot = snapshot;
      if (snapshot.health === "error" || snapshot.error) {
        if (!runtime.retryAtMs) this.recordSourceFailure(runtime);
      } else {
        runtime.consecutiveFailures = 0;
        runtime.lastSuccessAt = new Date(this.now()).toISOString();
        runtime.retryAtMs = 0;
      }
      return this.decoratePlaybackSource(snapshot);
    } catch (cause) {
      const runtime = this.runtimeFor(fallbackId);
      runtime.pollLatencyMs = Math.max(0, Date.now() - startedAt);
      if (!runtime.retryAtMs) this.recordSourceFailure(runtime);
      const previous = runtime.lastSnapshot;
      return this.decoratePlaybackSource({
        ...(previous ?? fallbackPlaybackSourceStatus(fallbackId)),
        connected: false,
        currentTrack: null,
        error: publicSourceError(cause),
        health: "error",
        running: false,
      });
    }
  }

  private async setPlaybackSourceActive(
    source: PlaybackTrackSource,
    sourceId: string,
    active: boolean,
  ): Promise<void> {
    const runtime = this.runtimeFor(sourceId);
    runtime.activeRequested = active;
    if (!source.setActive) return;
    if (active && runtime.retryAtMs > this.now()) return;
    if (active) runtime.retryAtMs = 0;
    try {
      await withTimeout(
        Promise.resolve(source.setActive(active)),
        this.options.statusTimeoutMs ?? 1_500,
        "track_source_activation_timeout",
      );
    } catch (cause) {
      this.recordSourceFailure(runtime);
      runtime.lastSnapshot = {
        ...(runtime.lastSnapshot ?? fallbackPlaybackSourceStatus(sourceId)),
        connected: false,
        currentTrack: null,
        error: publicSourceError(cause),
        health: "error",
        running: false,
      };
    }
  }

  private decoratePlaybackSource(
    source: PlaybackTrackSourceStatus,
    selection: { authoritative?: boolean; selected?: boolean } = {},
  ): PlaybackTrackSourceStatus {
    const runtime = this.runtimeFor(source.id);
    const retryAt = runtime.retryAtMs > this.now() ? runtime.retryAtMs : 0;
    const eventTime = source.updatedAt ? Date.parse(source.updatedAt) : NaN;
    return {
      ...source,
      ...selection,
      observability: {
        activeRequested: runtime.activeRequested,
        consecutiveFailures: runtime.consecutiveFailures,
        eventAgeMs: Number.isFinite(eventTime)
          ? Math.max(0, this.now() - eventTime)
          : undefined,
        lastFailureAt: runtime.lastFailureAt,
        lastSuccessAt: runtime.lastSuccessAt,
        lifecycle: !runtime.activeRequested
          ? "inactive"
          : retryAt
            ? "backoff"
            : source.health === "error"
              ? "error"
              : "listening",
        pollLatencyMs: runtime.pollLatencyMs,
        retryAt: retryAt ? new Date(retryAt).toISOString() : undefined,
      },
    };
  }

  private recordSourceFailure(runtime: SourceRuntime): void {
    runtime.consecutiveFailures += 1;
    runtime.lastFailureAt = new Date(this.now()).toISOString();
    const delayMs = Math.min(
      30_000,
      1_000 * 2 ** Math.min(5, runtime.consecutiveFailures - 1),
    );
    runtime.retryAtMs = this.now() + delayMs;
  }

  private runtimeFor(sourceId: string): SourceRuntime {
    const existing = this.sourceRuntime.get(sourceId);
    if (existing) return existing;
    const runtime: SourceRuntime = {
      activeRequested: false,
      consecutiveFailures: 0,
      pollLatencyMs: 0,
      retryAtMs: 0,
    };
    this.sourceRuntime.set(sourceId, runtime);
    return runtime;
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }
}

function fallbackPlaybackSourceStatus(id: string): PlaybackTrackSourceStatus {
  return {
    available: false,
    capabilities: { currentTrack: false, upcomingTracks: false },
    connected: false,
    currentTrack: null,
    health: "error",
    id,
    kind: "dj-software",
    name: id,
    running: false,
    upcomingTracks: [],
  };
}

function publicSourceError(cause: unknown): string {
  return cause instanceof Error && cause.message
    ? cause.message
    : "track_source_status_failed";
}

function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  errorCode: string,
): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  return Promise.race([
    operation,
    new Promise<T>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(errorCode)), timeoutMs);
      timer.unref();
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function withoutCuratorTracks(
  status: CuratorLiveSourceStatus,
): CuratorLiveSourceStatus {
  return {
    ...status,
    currentTrack: null,
    upcomingTracks: [],
  };
}

function curatorSource(
  status: ReturnType<EventSetStatusSource>,
): CuratorLiveSourceStatus {
  const enabled = status.connection.spotifyLiveEnabled;
  return {
    id: "playlist-curator",
    connected: status.connection.connected,
    enabled,
    currentTrack: runtimeTrack(status.current, "current"),
    upcomingTracks: status.next
      ? [runtimeTrack(status.next, "queue")!].filter(Boolean)
      : [],
    updatedAt: status.liveUpdatedAt ?? status.updatedAt,
    error: status.error ?? undefined,
  };
}

function runtimeTrack(
  track: ReturnType<EventSetStatusSource>["current"],
  source: "current" | "queue",
): TrackTimelineItem | null {
  if (!track) return null;
  return {
    id:
      track.eventSetTrackId ??
      track.canonicalTrackId ??
      `${track.artist}:${track.title}`,
    artists: track.artist ? [track.artist] : [],
    providerId: "playlist-curator",
    source,
    sourceText: track.source,
    title: track.title,
  };
}

function shazamTrack(match: ShazamKitRecognizedTrack): TrackTimelineItem {
  return {
    id: `shazamkit:${match.id}`,
    artists: match.artist ? [match.artist] : [],
    confidence: match.confidence,
    externalUrl: match.webUrl,
    genre: match.genres?.[0],
    providerId: "shazamkit",
    source: "recognized",
    sourceText: "ShazamKit",
    title: match.title,
  };
}
