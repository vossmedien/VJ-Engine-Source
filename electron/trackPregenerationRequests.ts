import crypto from "node:crypto";
import type { EventModePresetId, EventModeRunRequest } from "./aiVideoJobs";
import type { CuratorRunRequest } from "./curatorJobs";
import type { TrackSongContext } from "./trackSourceContracts";
import type {
  TrackPregenerationRunRequest,
  TrackPregenerationRunStatus,
} from "./trackPregenerationQueue";

export function activeRunKey(
  contexts: TrackSongContext[],
  request: TrackPregenerationRunRequest,
): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        contexts: contexts.map((context) => ({
          artist: context.artist,
          contextSummary: stableContextSummary(context),
          contextSource: context.contextSource,
          genre: context.genre,
          id: context.id,
          lyricsSummary: stableLyricsSummary(context),
          title: context.title,
          trackId: context.trackId,
        })),
        request: normalizedRunRequest(request),
      }),
    )
    .digest("hex");
}

export function shouldSupersedeRunning(
  request: TrackPregenerationRunRequest,
): boolean {
  return request.supersedeRunning !== false;
}

export function curatorRequest(
  context: TrackSongContext,
  request: TrackPregenerationRunRequest,
  excludedAssetIds: string[] = [],
  runId?: string,
): CuratorRunRequest {
  const durationWindow = discoveryDurationWindow(request);
  return {
    style: discoveryStyleForContext(context),
    providers: request.discoveryProviders?.length
      ? request.discoveryProviders
      : ["youtube"],
    targetCount: clampInt(request.discoveryTargetCount, 1, 6, 1),
    maxDownloads: clampInt(request.discoveryMaxDownloads, 1, 6, 3),
    perQueryLimit: clampInt(request.discoveryPerQueryLimit, 2, 20, 4),
    minDurationSeconds: durationWindow.min,
    maxDurationSeconds: durationWindow.max,
    minQualityScore: clampQuality(request.discoveryMinQualityScore),
    rejectTags: request.discoveryRejectTags?.length
      ? request.discoveryRejectTags
      : ["static", "visualizer", "slideshow", "image", "photo"],
    sourceMetadata: trackSourceMetadata(context, excludedAssetIds, runId),
  };
}

export function runAssetIdsBeforeTask(
  run: TrackPregenerationRunStatus,
  taskIndex: number,
): string[] {
  return uniqueStrings(
    run.tasks
      .slice(0, taskIndex)
      .flatMap((task) => [
        ...(task.curatorAssetIds ?? []),
        ...(task.eventAssetIds ?? []),
      ]),
  );
}

export function eventRunRequest(
  context: TrackSongContext,
  request: TrackPregenerationRunRequest,
): EventModeRunRequest {
  return {
    presetIds: request.aiPresetIds?.length
      ? request.aiPresetIds
      : aiPresetIdsForContext(context),
    targetCount: 1,
    seconds: clampInt(request.aiSeconds, 3, 12, 8),
    mock: request.mock !== false,
    confirmedCost: Boolean(request.confirmedCost || request.mock !== false),
    trackContext: {
      artist: context.artist,
      bpm: context.bpm,
      durationMs: context.durationMs,
      contextSource: context.contextSource,
      genre: context.genre,
      contextSummary:
        context.contextSummary || context.lyricsSummary || context.summary,
      isPlaying: context.isPlaying,
      lyricsSummary: context.lyricsSummary || context.summary,
      position: context.position,
      progressMs: context.progressMs,
      providerId: context.providerId,
      source: context.source,
      title: context.title,
      trackId: context.trackId,
    },
  };
}

export function shouldIncludeDiscovery(
  request: TrackPregenerationRunRequest,
): boolean {
  return request.includeDiscovery !== false;
}

export function clampMaxTracks(value: number | undefined): number {
  return clampInt(value, 1, 10, 5);
}

function normalizedRunRequest(
  request: TrackPregenerationRunRequest,
): Record<string, unknown> {
  return {
    aiPresetIds: request.aiPresetIds ?? [],
    aiSeconds: request.aiSeconds,
    confirmedCost: Boolean(request.confirmedCost),
    discoveryMaxDownloads: request.discoveryMaxDownloads,
    discoveryMaxDurationSeconds: request.discoveryMaxDurationSeconds,
    discoveryMinDurationSeconds: request.discoveryMinDurationSeconds,
    discoveryMinQualityScore: request.discoveryMinQualityScore,
    discoveryPerQueryLimit: request.discoveryPerQueryLimit,
    discoveryProviders: request.discoveryProviders ?? [],
    discoveryRejectTags: request.discoveryRejectTags ?? [],
    discoveryTargetCount: request.discoveryTargetCount,
    includeAi: Boolean(request.includeAi),
    includeDiscovery: request.includeDiscovery !== false,
    maxTracks: request.maxTracks,
    mock: Boolean(request.mock),
    supersedeRunning: shouldSupersedeRunning(request),
    useWebMetadata: request.useWebMetadata === true,
  };
}

function stableContextSummary(context: TrackSongContext): string {
  return context.contextSource === "metadata" ||
    context.contextSource === "live"
    ? ""
    : context.contextSummary;
}

function stableLyricsSummary(context: TrackSongContext): string {
  return context.contextSource === "lyrics-summary"
    ? context.lyricsSummary
    : "";
}

function trackSourceMetadata(
  context: TrackSongContext,
  excludedAssetIds: string[],
  runId?: string,
): Record<string, unknown> {
  const trackContext = {
    artist: context.artist,
    bpm: context.bpm,
    contextSummary: context.contextSummary || undefined,
    contextSource: context.contextSource,
    durationMs: context.durationMs,
    genre: context.genre,
    isPlaying: context.isPlaying,
    lyricsSummary: context.lyricsSummary || undefined,
    position: context.position,
    progressMs: context.progressMs,
    providerId: context.providerId,
    source: context.source,
    title: context.title,
  };
  const metadata: Record<string, unknown> = {
    operation_scope: "track-pregeneration",
    operation_title: context.title,
    track_context: trackContext,
    track_pregeneration_run_id: runId,
    track_links: [
      {
        canonicalTrackId: context.trackId,
        trackIds: [context.trackId],
        ...trackContext,
        source: "track-pregeneration",
        matchScore: 100,
      },
    ],
  };
  if (excludedAssetIds.length > 0) {
    metadata.excluded_asset_ids = excludedAssetIds;
  }
  return metadata;
}

function discoveryStyleForContext(context: TrackSongContext): string {
  const haystack = contextHaystack(context);
  const styles = [
    primaryMusicStyle(haystack),
    ...trackVisualStyles(haystack),
    "crowd",
    "dancer",
    "footage",
  ];
  return [...new Set(styles)].filter(Boolean).slice(0, 6).join("+");
}

function contextHaystack(context: TrackSongContext): string {
  return [
    context.title,
    context.artist,
    context.genre,
    context.contextSummary,
    context.lyricsSummary,
    context.searchTerm,
  ]
    .join(" ")
    .toLowerCase();
}

function primaryMusicStyle(haystack: string): string {
  if (/\b(minimal|microhouse)\b/u.test(haystack)) return "minimal";
  if (/\b(house|disco)\b/u.test(haystack)) return "house";
  if (/\b(rave|trance|psytrance|acid)\b/u.test(haystack)) return "rave";
  return "techno";
}

function trackVisualStyles(haystack: string): string[] {
  const styles: string[] = [];
  const mappings: Array<[RegExp, string]> = [
    [/\b(industrial|warehouse|underground|factory|basement)\b/u, "industrial"],
    [/\b(dark|night|shadow|black|void)\b/u, "night"],
    [/\b(euphoric|euphoria|release|uplifting|hands up|bright)\b/u, "euphoric"],
    [/\b(urban|city|street|metro|neon)\b/u, "urban"],
    [/\b(sweaty|sweat|dense|packed|heavy|bodies)\b/u, "sweaty"],
    [/\b(retro|vintage|commercial|werbespot|80s|90s)\b/u, "retro"],
    [/\b(tunnel|subway|metro|drive|fahrt)\b/u, "tunnel"],
    [/\b(abstract|macro|neon|city|urban)\b/u, "abstract"],
  ];
  for (const [pattern, style] of mappings) {
    if (pattern.test(haystack)) styles.push(style);
  }
  return styles;
}

function aiPresetIdsForContext(context: TrackSongContext): EventModePresetId[] {
  const haystack = contextHaystack(context);
  if (/\b(retro|vintage|commercial|werbespot|80s|90s)\b/u.test(haystack)) {
    return ["retro"];
  }
  if (/\b(yoga|meditation|breath|calm|relax|zen|spa)\b/u.test(haystack)) {
    return ["yoga", "ambient", "nature"];
  }
  if (/\b(ambient|downtempo|chill|slow|soundscape|sleep)\b/u.test(haystack)) {
    return ["ambient", "nature"];
  }
  if (/\b(rap|hip hop|hip-hop|trap|drill|street|urban)\b/u.test(haystack)) {
    return ["rap", "dancer", "crowd"];
  }
  if (/\b(dinner|lounge|bar|restaurant|cocktail|warm)\b/u.test(haystack)) {
    return ["dinner", "ambient"];
  }
  if (
    /\b(rave|trance|acid|techno|industrial|warehouse|dark)\b/u.test(haystack)
  ) {
    return ["techno"];
  }
  if (/\b(house|disco|party|friends|euphoric|release)\b/u.test(haystack)) {
    return ["party"];
  }
  if (/\b(dancer|dancing|sweaty|packed|dense)\b/u.test(haystack)) {
    return ["crowd"];
  }
  return ["open"];
}

function discoveryDurationWindow(request: TrackPregenerationRunRequest): {
  min: number;
  max: number;
} {
  const min = clampInt(request.discoveryMinDurationSeconds, 8, 600, 45);
  const max = clampInt(request.discoveryMaxDurationSeconds, 15, 1800, 420);
  return max >= min ? { min, max } : { min: max, max: min };
}

function clampQuality(value: number | undefined): number {
  const candidate = Number(value);
  return Number.isFinite(candidate)
    ? Math.min(0.95, Math.max(0, candidate))
    : 0.35;
}

function uniqueStrings(values: Iterable<unknown>): string[] {
  return [
    ...new Set(
      [...values].map((value) => String(value ?? "").trim()).filter(Boolean),
    ),
  ];
}

function clampInt(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  const candidate = Number(value);
  return Number.isFinite(candidate)
    ? Math.min(max, Math.max(min, Math.round(candidate)))
    : fallback;
}
