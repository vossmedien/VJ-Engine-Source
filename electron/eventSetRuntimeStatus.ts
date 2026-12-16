import type {
  EventSetRuntimePreparation,
  EventSetRuntimeStatus,
} from "./eventSetApplicationContracts";
import type { EventSetTrack, SpotifyLiveStatus } from "./eventSetContracts";
import type {
  EventSetLiveTrackResolver,
  EventSetPreparationJob,
  EventSetRuntimeTrack,
  LocalEventSetState,
  LocalEventSetSummary,
} from "./eventSetDomain";

export function runtimeTracks(
  state: LocalEventSetState,
  tracks: EventSetTrack[],
  live: SpotifyLiveStatus | null,
  resolver: EventSetLiveTrackResolver,
): Pick<EventSetRuntimeStatus, "current" | "next"> {
  if (state.mode === "spotify-live") {
    return {
      current: liveTrack(live?.current ?? null, tracks, resolver),
      next: liveTrack(live?.next ?? null, tracks, resolver),
    };
  }
  return {
    current: manualTrack(tracks[state.manualPosition]),
    next: manualTrack(tracks[state.manualPosition + 1]),
  };
}

export function isStaleVersion(
  state: LocalEventSetState,
  latest: LocalEventSetSummary | undefined,
): boolean {
  return Boolean(latest && state.activeVersionId !== latest.latestVersionId);
}

export function compactPreparation(
  job: EventSetPreparationJob | null,
): EventSetRuntimePreparation | null {
  if (!job) return null;
  return {
    id: job.id,
    eventSetId: job.eventSetId,
    versionId: job.versionId,
    status: job.status,
    revision: job.revision,
    readyTracks: job.readyTracks,
    totalTracks: job.totalTracks,
    poolReady: job.poolReady,
    offlineReady: job.offlineReady,
    errorCode: job.errorCode,
    config: {
      targetPerTrack: job.config.targetPerTrack,
      poolTarget: job.config.poolTarget,
      includeAi: job.config.includeAi,
      aiBudgetUsd: job.config.aiBudgetUsd,
    },
  };
}

export function remainingTrackMs(
  live: SpotifyLiveStatus | null,
): number | null {
  if (!live?.current || live.progressMs === null) return null;
  return Math.max(0, live.current.durationMs - live.progressMs);
}

function manualTrack(
  track: EventSetTrack | undefined,
): EventSetRuntimeTrack | null {
  if (!track) return null;
  return {
    canonicalTrackId: track.canonicalKey,
    eventSetTrackId: track.id,
    position: track.position,
    title: track.trackName,
    artist: track.artistName,
    matchQuality: "manual",
    source: "event-set",
  };
}

function liveTrack(
  live: SpotifyLiveStatus["current"],
  tracks: EventSetTrack[],
  resolver: EventSetLiveTrackResolver,
): EventSetRuntimeTrack | null {
  if (!live) return null;
  const canonicalId = resolver.resolveLiveTrack(live);
  const exact = tracks.find((track) => track.canonicalKey === canonicalId);
  if (exact) {
    return {
      ...manualTrack(exact)!,
      matchQuality: "exact",
      source: "spotify-live",
    };
  }
  return {
    canonicalTrackId: null,
    eventSetTrackId: null,
    position: null,
    title: live.title,
    artist: live.artists.map((artist) => artist.name).join(", "),
    matchQuality: "fallback",
    source: "shared-pool",
  };
}
