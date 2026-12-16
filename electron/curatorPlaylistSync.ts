import type { CuratorRunRequest, CuratorRunStatus } from "./curatorJobs";
import { normalizeAutopilotBlockReason } from "./autopilotContinuationBlock";
import type { LibraryPlaylistSyncMode } from "./libraryPlaylistSync";
import {
  playlistCoverageTargetReached,
  playlistPlaybackCoverageSeconds,
} from "./playlistCoverage";
import type { PlayerState } from "./playerState";

export type CuratorCompletionSyncOptions = {
  minDurationSeconds?: number;
  mode: LibraryPlaylistSyncMode;
  targetCount?: number;
  targetDurationSeconds?: number;
};

const MAX_AUTOPILOT_CONTINUATIONS = 3;
const LONG_SET_SECONDS_PER_CONTINUATION = 60;
const MAX_LONG_SET_AUTOPILOT_CONTINUATIONS = 180;
const MAX_STALLED_AUTOPILOT_CONTINUATIONS = 6;
const MAX_LONG_SET_STALLED_AUTOPILOT_CONTINUATIONS = 20;
const FINAL_MILE_MISSING_SECONDS = 10 * 60;
const AUTOPILOT_SLOT_SECONDS = 45;
const LONG_SET_ACCELERATION_SECONDS = 60 * 60;
const DEFAULT_SET_AUTOPILOT_CONTINUATION_TIMEOUT_SECONDS = 900;
const MAX_SET_AUTOPILOT_CONTINUATION_TIMEOUT_SECONDS = 3600;
const DEFAULT_AUTOPILOT_QUERY_LIMIT = 18;
const LONG_SET_QUERY_LIMIT = 4;
const LONG_SET_PER_QUERY_LIMIT = 80;
const LONG_SET_YOUTUBE_DOWNLOAD_CAP = 8;
const LONG_SET_YOUTUBE_MAX_DURATION_SECONDS = 180;
const LONG_SET_QUERY_WINDOWS_PER_STOCK_PAGE = 5;
const MAX_AUTOPILOT_STOCK_PAGE = 100;
const AUTOPILOT_CONTINUATION_STYLE_ROTATIONS = [
  "dancer,footage,crowd,night,urban",
  "dancer,footage,house,rave,sweaty",
  "footage,crowd,industrial,urban,retro",
  "dancer,footage,euphoric,night,sweaty",
  "crowd,footage,rave,euphoric,festival",
  "dancer,footage,urban,night,house",
  "footage,industrial,warehouse,crowd,techno",
  "lastmile,dancer,crowd,street,urban,rap",
  "lastmile,footage,crowd,club,night,minimal",
  "lastmile,dancer,footage,retro,party,crowd",
  "lastmile,nightlife,footage,broll,crowd,dancer",
  "lastmile,disco,archive,footage,crowd,dancer",
  "lastmile,nightlife,urban,house,dancer,footage",
  "lastmile,archive,club,nightlife,crowd,footage",
];
const CALM_AUTOPILOT_STYLE_ROTATIONS = [
  "ambient,nature,footage",
  "yoga,ambient,nature",
  "dinner,ambient,footage",
];
const NETWORK_PROVIDER_IDS = new Set(["youtube", "pexels", "pixabay"]);
const HARD_PROVIDER_GATE_PATTERNS = [
  "api key",
  "apikey",
  "authorization",
  "bot",
  "cookies-from-browser",
  "forbidden",
  "http error 401",
  "http error 403",
  "http error 429",
  "not a bot",
  "not configured",
  "quota",
  "rate limit",
  "rate-limit",
  "resource_exhausted",
  "sign in to confirm",
  "too many requests",
  "unauthorized",
];

export function curatorCompletionSyncOptions(
  request: CuratorRunRequest,
): CuratorCompletionSyncOptions {
  if (request.sourceMetadata?.operation_scope === "track-pregeneration") {
    return { mode: "append-context", targetCount: 3 };
  }

  const targetCount = Number(request.targetCount);
  const targetDurationSeconds = cleanTargetDuration(
    request.targetDurationSeconds,
  );
  const syncTargetDurationSeconds = setAutopilotScope(request.sourceMetadata)
    ? autopilotCompletionTargetDurationSeconds(request.targetDurationSeconds)
    : targetDurationSeconds;
  const fallbackTargetCount = targetDurationSeconds
    ? targetCountForDuration(targetDurationSeconds)
    : undefined;

  if (
    (!Number.isFinite(targetCount) || targetCount <= 0) &&
    !fallbackTargetCount
  ) {
    return { mode: "append-new" };
  }

  return {
    mode: "fill-target",
    targetCount: cleanTargetCount(targetCount || fallbackTargetCount),
    ...(positiveNumber(request.minDurationSeconds)
      ? { minDurationSeconds: positiveNumber(request.minDurationSeconds) }
      : {}),
    ...(syncTargetDurationSeconds
      ? { targetDurationSeconds: syncTargetDurationSeconds }
      : {}),
  };
}

export function curatorRunChangedLibrary(run: CuratorRunStatus): boolean {
  const summary = recordFromUnknown(run.summary);
  const readyAssetIds = summary?.ready_asset_ids;

  if (!Array.isArray(readyAssetIds)) {
    return true;
  }

  return readyAssetIds.some(
    (assetId) => typeof assetId === "string" && assetId.trim().length > 0,
  );
}

function cleanTargetDuration(value: number | undefined): number | undefined {
  const duration = Number(value);

  return Number.isFinite(duration) && duration > 0
    ? Math.floor(duration)
    : undefined;
}

export function continueAutopilotCuratorRun(
  state: PlayerState,
  request: CuratorRunRequest,
  run: CuratorRunStatus,
  startRun: (request: CuratorRunRequest) => unknown,
): boolean {
  const nextRequest = nextAutopilotCuratorRequest(state, request, run);

  if (!nextRequest) {
    return false;
  }

  startRun(nextRequest);
  return true;
}

export function initialSetAutopilotWorkerRequest(
  state: PlayerState,
  request: CuratorRunRequest,
): CuratorRunRequest {
  const targetDurationSeconds = cleanTargetDuration(
    request.targetDurationSeconds,
  );

  if (!targetDurationSeconds || !setAutopilotScope(request.sourceMetadata)) {
    return request;
  }

  const playlistDuration = playlistPlaybackCoverageSeconds(state.playlist, {
    maxClipLoops: state.visual.settings.maxClipLoops,
  });
  const missingDurationSeconds = Math.max(
    0,
    Math.ceil(targetDurationSeconds - playlistDuration),
  );

  if (missingDurationSeconds === 0) {
    return request;
  }

  const targetCount = continuationTargetCountForMissingDuration(
    missingDurationSeconds,
    positiveNumber(request.maxDownloads) ?? 3,
  );

  return {
    ...request,
    minDurationSeconds: continuationMinDurationSeconds(
      request,
      1,
      missingDurationSeconds,
    ),
    sourceMetadata: {
      ...(request.sourceMetadata ?? {}),
      autopilot_batch_target_count: targetCount,
      autopilot_current_duration_seconds: Math.floor(playlistDuration),
      autopilot_missing_duration_seconds: missingDurationSeconds,
      autopilot_original_target_count: cleanTargetCount(request.targetCount),
      excluded_asset_ids: playlistAssetIds(state),
    },
    targetCount,
  };
}

export function nextAutopilotCuratorRequest(
  state: PlayerState,
  request: CuratorRunRequest,
  run: CuratorRunStatus,
): CuratorRunRequest | null {
  if (request.sourceMetadata?.operation_scope === "track-pregeneration") {
    return null;
  }

  const requestedTargetDurationSeconds = cleanTargetDuration(
    request.targetDurationSeconds,
  );
  const completionTargetDurationSeconds =
    autopilotCompletionTargetDurationSeconds(request.targetDurationSeconds);

  if (!requestedTargetDurationSeconds || run.status !== "completed") {
    return null;
  }

  const targetCount = cleanTargetCount(request.targetCount);
  const playlistDuration = playlistPlaybackCoverageSeconds(state.playlist, {
    maxClipLoops: state.visual.settings.maxClipLoops,
  });
  const missingDurationSeconds = Math.max(
    0,
    Math.ceil(completionTargetDurationSeconds - playlistDuration),
  );

  if (
    playlistCoverageTargetReached({
      playlistCount: state.playlist.length,
      playlistDurationSeconds: playlistDuration,
      targetCount,
      targetDurationSeconds: completionTargetDurationSeconds,
    })
  ) {
    return null;
  }

  if (autopilotContinuationBlockReason(request) === "source-exhausted") {
    return null;
  }

  const nextAttempt = continuationAttempt(request.sourceMetadata) + 1;
  const maxAttempts = configuredMaxContinuationAttempts(
    request.sourceMetadata,
    maxContinuationAttempts(requestedTargetDurationSeconds),
  );
  const baseStyle = autopilotBaseStyle(request);
  const maxDownloads = continuationMaxDownloads(request, nextAttempt);
  const originalTargetCount = originalAutopilotTargetCount(
    request,
    targetCount,
  );
  const continuationTargetCount = continuationTargetCountForMissingDuration(
    missingDurationSeconds,
    maxDownloads,
  );
  const durationProgressed = autopilotDurationProgressed(
    request.sourceMetadata,
    playlistDuration,
    run,
  );
  const stalledAttempts = nextStalledAttempts(
    request.sourceMetadata,
    durationProgressed,
  );
  const maxStalledAttempts = maxStalledContinuationAttempts(
    requestedTargetDurationSeconds,
    missingDurationSeconds,
  );

  if (nextAttempt > maxAttempts) {
    return null;
  }

  if (shouldStopAfterStalledAttempts(stalledAttempts, maxStalledAttempts)) {
    return null;
  }

  const blockReason = nextAutopilotBlockReason(
    request,
    stalledAttempts,
    maxStalledAttempts,
  );

  return {
    ...request,
    maxDownloads,
    maxDurationSeconds: continuationMaxDurationSeconds(request, nextAttempt),
    minDurationSeconds: continuationMinDurationSeconds(
      request,
      nextAttempt,
      missingDurationSeconds,
    ),
    perQueryLimit: continuationPerQueryLimit(request, nextAttempt),
    providers: continuationProviders(request.providers, run),
    sourceMetadata: {
      ...(request.sourceMetadata ?? {}),
      autopilot_continuation_attempt: nextAttempt,
      autopilot_current_duration_seconds: Math.floor(playlistDuration),
      autopilot_max_continuation_attempts: maxAttempts,
      autopilot_max_stalled_attempts: maxStalledAttempts,
      autopilot_missing_duration_seconds: missingDurationSeconds,
      autopilot_query_limit: continuationQueryLimit(
        requestedTargetDurationSeconds,
      ),
      autopilot_stock_page: stockPageForContinuation(
        nextAttempt,
        requestedTargetDurationSeconds,
      ),
      autopilot_base_style: baseStyle,
      autopilot_original_target_count: originalTargetCount,
      autopilot_batch_target_count: continuationTargetCount,
      autopilot_block_reason: blockReason,
      autopilot_provider_download_limits:
        continuationProviderDownloadLimits(request),
      autopilot_provider_max_duration_seconds:
        continuationProviderMaxDurationSeconds(request),
      autopilot_provider_blocked_ids: continuationProviderBlockedIds(
        request.providers,
        run,
      ),
      autopilot_stalled_attempts: stalledAttempts,
      excluded_asset_ids: playlistAssetIds(state),
      operation_title: "Autopilot continuation",
      operation_scope: "set-autopilot-continuation",
      parent_curator_run_id: run.id,
    },
    style: continuationStyle(baseStyle, nextAttempt),
    targetCount: continuationTargetCount,
    targetDurationSeconds: requestedTargetDurationSeconds,
    timeoutSeconds: continuationTimeoutSeconds(request),
  };
}

export function autopilotCompletionTargetDurationSeconds(
  value: number | undefined,
): number {
  return cleanTargetDuration(value) ?? 0;
}

function cleanTargetCount(value: number | undefined): number {
  const target = Number(value);

  return Number.isFinite(target) && target > 0 ? Math.floor(target) : 1;
}

function continuationTargetCountForMissingDuration(
  missingDurationSeconds: number,
  maxDownloads: number,
): number {
  const missingSlots = Math.max(
    1,
    Math.ceil(missingDurationSeconds / AUTOPILOT_SLOT_SECONDS),
  );

  return Math.max(1, Math.min(missingSlots, maxDownloads));
}

function originalAutopilotTargetCount(
  request: CuratorRunRequest,
  fallback: number,
): number {
  const fromContinuation = positiveNumber(
    request.sourceMetadata?.autopilot_original_target_count as
      number | undefined,
  );
  const fromInitial = positiveNumber(
    request.sourceMetadata?.autopilot_target_count as number | undefined,
  );

  return fromContinuation ?? fromInitial ?? fallback;
}

function continuationAttempt(metadata: Record<string, unknown> | undefined) {
  const attempt = Number(metadata?.autopilot_continuation_attempt);

  return Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
}

function continuationMaxDownloads(
  request: CuratorRunRequest,
  attempt: number,
): number {
  const configured = positiveNumber(request.maxDownloads);
  const targetDurationSeconds = cleanTargetDuration(
    request.targetDurationSeconds,
  );

  if (isLongSetTarget(targetDurationSeconds)) {
    if (
      request.providers?.includes("youtube") &&
      !hasStockProvider(request.providers)
    ) {
      return Math.max(
        1,
        Math.min(
          configured ?? LONG_SET_YOUTUBE_DOWNLOAD_CAP,
          LONG_SET_YOUTUBE_DOWNLOAD_CAP,
        ),
      );
    }

    const cap = attempt >= 8 ? 48 : attempt >= 3 ? 32 : 24;
    return Math.max(1, Math.min(Math.max(configured ?? 0, cap), cap));
  }

  const cap = attempt >= 10 ? 24 : attempt >= 4 ? 16 : 12;

  return Math.max(1, Math.min(configured ?? cap, cap));
}

function continuationMaxDurationSeconds(
  request: CuratorRunRequest,
  attempt: number,
): number | undefined {
  const configured = positiveNumber(request.maxDurationSeconds);
  const targetDurationSeconds = cleanTargetDuration(
    request.targetDurationSeconds,
  );

  if (
    isLongSetTarget(targetDurationSeconds) &&
    request.providers?.includes("youtube") &&
    !hasStockProvider(request.providers)
  ) {
    return Math.min(
      configured ?? LONG_SET_YOUTUBE_MAX_DURATION_SECONDS,
      LONG_SET_YOUTUBE_MAX_DURATION_SECONDS,
    );
  }

  if (attempt <= 1) {
    return configured;
  }

  if (attempt >= 6) {
    return Math.max(configured ?? 0, 1200);
  }

  return Math.max(configured ?? 0, 900);
}

function continuationMinDurationSeconds(
  request: CuratorRunRequest,
  attempt: number,
  missingDurationSeconds: number,
): number | undefined {
  const configured = positiveNumber(request.minDurationSeconds);
  const targetDurationSeconds = cleanTargetDuration(
    request.targetDurationSeconds,
  );

  if (!configured) {
    return configured;
  }

  if (isLongSetTarget(targetDurationSeconds) && missingDurationSeconds <= 120) {
    return Math.min(configured, 8);
  }

  if (attempt <= 1) {
    return configured;
  }

  if (!hasStockProvider(request.providers)) {
    return configured;
  }

  if (isLongSetTarget(targetDurationSeconds)) {
    return Math.min(configured, attempt >= 4 ? 10 : 12);
  }

  return Math.min(configured, attempt >= 8 ? 10 : attempt >= 4 ? 15 : 20);
}

function continuationPerQueryLimit(
  request: CuratorRunRequest,
  attempt: number,
): number | undefined {
  const configured = positiveNumber(request.perQueryLimit);
  const targetDurationSeconds = cleanTargetDuration(
    request.targetDurationSeconds,
  );

  if (isLongSetTarget(targetDurationSeconds)) {
    const cap = LONG_SET_PER_QUERY_LIMIT;
    return Math.max(1, Math.min(Math.max(configured ?? 0, cap), cap));
  }

  const cap = attempt >= 6 ? 8 : attempt >= 3 ? 6 : 4;

  return Math.max(1, Math.min(configured ?? cap, cap));
}

function isLongSetTarget(targetDurationSeconds: number | undefined): boolean {
  return Boolean(
    targetDurationSeconds &&
    targetDurationSeconds >= LONG_SET_ACCELERATION_SECONDS,
  );
}

function continuationQueryLimit(targetDurationSeconds: number): number {
  return isLongSetTarget(targetDurationSeconds)
    ? LONG_SET_QUERY_LIMIT
    : DEFAULT_AUTOPILOT_QUERY_LIMIT;
}

function continuationStyle(style: string | undefined, attempt: number): string {
  const base = cleanStyle(style);
  const calm = isCalmAutopilotStyle(base);
  const rotations = calm
    ? CALM_AUTOPILOT_STYLE_ROTATIONS
    : AUTOPILOT_CONTINUATION_STYLE_ROTATIONS;
  const rotated = rotations[(attempt - 1) % rotations.length];
  const fallback =
    !calm && attempt >= 8 && !rotated.includes("lastmile")
      ? `lastmile,${rotated}`
      : rotated;

  return base ? `${fallback},${base}` : fallback;
}

function continuationProviderDownloadLimits(
  request: CuratorRunRequest,
): Record<string, number> | undefined {
  const configured = positiveProviderLimits(
    request.sourceMetadata?.autopilot_provider_download_limits,
  );

  if (!mixedStockAndYouTubeLongSet(request)) {
    return configured;
  }

  return {
    ...configured,
    youtube: Math.min(
      configured.youtube ?? LONG_SET_YOUTUBE_DOWNLOAD_CAP,
      LONG_SET_YOUTUBE_DOWNLOAD_CAP,
    ),
  };
}

function continuationProviderMaxDurationSeconds(
  request: CuratorRunRequest,
): Record<string, number> | undefined {
  const configured = positiveProviderLimits(
    request.sourceMetadata?.autopilot_provider_max_duration_seconds,
  );

  if (!mixedStockAndYouTubeLongSet(request)) {
    return configured;
  }

  return {
    ...configured,
    youtube: Math.min(
      configured.youtube ?? LONG_SET_YOUTUBE_MAX_DURATION_SECONDS,
      LONG_SET_YOUTUBE_MAX_DURATION_SECONDS,
    ),
  };
}

function mixedStockAndYouTubeLongSet(request: CuratorRunRequest): boolean {
  return Boolean(
    isLongSetTarget(cleanTargetDuration(request.targetDurationSeconds)) &&
    request.providers?.includes("youtube") &&
    hasStockProvider(request.providers),
  );
}

function positiveProviderLimits(value: unknown): Record<string, number> {
  const record = recordFromUnknown(value);

  if (!record) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(record).flatMap(([providerId, rawLimit]) => {
      const limit = positiveNumber(Number(rawLimit));

      return providerId && limit ? [[providerId, limit]] : [];
    }),
  );
}

function autopilotBaseStyle(request: CuratorRunRequest): string | undefined {
  const fromMetadata = request.sourceMetadata?.autopilot_base_style;

  return typeof fromMetadata === "string" && fromMetadata.trim()
    ? fromMetadata
    : request.style;
}

function maxContinuationAttempts(targetDurationSeconds: number): number {
  const durationBasedAttempts = Math.ceil(
    targetDurationSeconds / LONG_SET_SECONDS_PER_CONTINUATION,
  );

  return Math.max(
    MAX_AUTOPILOT_CONTINUATIONS,
    Math.min(MAX_LONG_SET_AUTOPILOT_CONTINUATIONS, durationBasedAttempts),
  );
}

function configuredMaxContinuationAttempts(
  metadata: Record<string, unknown> | undefined,
  fallback: number,
): number {
  const configured = Number(metadata?.autopilot_max_continuation_attempts);

  return Number.isFinite(configured) && configured > 0
    ? Math.min(fallback, Math.floor(configured))
    : fallback;
}

function setAutopilotScope(
  metadata: Record<string, unknown> | undefined,
): boolean {
  const scope = String(metadata?.operation_scope ?? "");

  return scope === "set-autopilot" || scope === "set-autopilot-continuation";
}

function maxStalledContinuationAttempts(
  targetDurationSeconds: number,
  missingDurationSeconds = Number.POSITIVE_INFINITY,
): number {
  if (
    targetDurationSeconds >= 30 * 60 &&
    missingDurationSeconds <= FINAL_MILE_MISSING_SECONDS
  ) {
    return MAX_LONG_SET_STALLED_AUTOPILOT_CONTINUATIONS;
  }

  return targetDurationSeconds >= 30 * 60
    ? MAX_LONG_SET_STALLED_AUTOPILOT_CONTINUATIONS
    : MAX_STALLED_AUTOPILOT_CONTINUATIONS;
}

function shouldStopAfterStalledAttempts(
  stalledAttempts: number,
  maxStalledAttempts: number,
): boolean {
  if (stalledAttempts <= maxStalledAttempts) {
    return false;
  }

  return true;
}

function nextAutopilotBlockReason(
  request: CuratorRunRequest,
  stalledAttempts: number,
  maxStalledAttempts: number,
): ReturnType<typeof normalizeAutopilotBlockReason> {
  const currentReason = autopilotContinuationBlockReason(request);

  if (currentReason) {
    return currentReason;
  }

  if (stalledAttempts >= maxStalledAttempts) {
    return "source-exhausted";
  }

  return undefined;
}

function autopilotContinuationBlockReason(
  request: CuratorRunRequest,
): ReturnType<typeof normalizeAutopilotBlockReason> {
  const metadata = request.sourceMetadata;

  return normalizeAutopilotBlockReason(
    metadata?.autopilot_block_reason ??
      metadata?.autopilot_ai_refill_unavailable_reason,
  );
}

function stockPageForContinuation(
  attempt: number,
  targetDurationSeconds: number,
): number {
  const normalizedAttempt = Math.max(1, attempt);
  const page = isLongSetTarget(targetDurationSeconds)
    ? Math.floor(
        (normalizedAttempt - 1) / LONG_SET_QUERY_WINDOWS_PER_STOCK_PAGE,
      ) + 1
    : normalizedAttempt;

  return ((page - 1) % MAX_AUTOPILOT_STOCK_PAGE) + 1;
}

function nextStalledAttempts(
  metadata: Record<string, unknown> | undefined,
  durationProgressed: boolean,
): number {
  if (durationProgressed) {
    return 0;
  }

  const current = Number(metadata?.autopilot_stalled_attempts);

  return Number.isFinite(current) && current > 0 ? Math.floor(current) + 1 : 1;
}

function autopilotDurationProgressed(
  metadata: Record<string, unknown> | undefined,
  playlistDuration: number,
  run: CuratorRunStatus,
): boolean {
  const previousDuration = Number(metadata?.autopilot_current_duration_seconds);

  if (Number.isFinite(previousDuration) && previousDuration > 0) {
    return playlistDuration > Math.floor(previousDuration) + 1;
  }

  return runDeliveredAssetCount(run) > 0;
}

function runDeliveredAssetCount(run: CuratorRunStatus): number {
  const summary = recordFromUnknown(run.summary);
  const counts = recordFromUnknown(summary?.candidate_status_counts);
  const ready = Number(counts?.ready ?? 0);

  if (Number.isFinite(ready) && ready > 0) {
    return ready;
  }

  const readyAssetIds = Array.isArray(summary?.ready_asset_ids)
    ? summary.ready_asset_ids
    : [];
  const candidatesSelected = Number(summary?.candidates_selected ?? 0);
  const downloadsAttempted = Number(summary?.downloads_attempted ?? 0);
  const createdNewAsset = candidatesSelected > 0 || downloadsAttempted > 0;

  return createdNewAsset ? readyAssetIds.length : 0;
}

function recordFromUnknown(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function positiveNumber(value: number | undefined): number | undefined {
  const candidate = Number(value);

  return Number.isFinite(candidate) && candidate > 0
    ? Math.floor(candidate)
    : undefined;
}

function hasStockProvider(providers: string[] | undefined): boolean {
  return Boolean(
    providers?.some(
      (provider) => provider === "pexels" || provider === "pixabay",
    ),
  );
}

function cleanStyle(style: string | undefined): string {
  return String(style ?? "").trim();
}

function isCalmAutopilotStyle(style: string): boolean {
  const normalized = style.toLowerCase();

  return [
    "ambient",
    "breathwork",
    "calm",
    "chill",
    "dinner",
    "forest",
    "meditation",
    "nature",
    "ocean",
    "relax",
    "spa",
    "water",
    "yoga",
  ].some((keyword) => normalized.includes(keyword));
}

function targetCountForDuration(targetDurationSeconds: number): number {
  return Math.max(1, Math.ceil(targetDurationSeconds / AUTOPILOT_SLOT_SECONDS));
}

function continuationTimeoutSeconds(request: CuratorRunRequest): number {
  const current = Number(request.timeoutSeconds);
  const targetDurationSeconds = cleanTargetDuration(
    request.targetDurationSeconds,
  );
  const maximum = isLongSetTarget(targetDurationSeconds)
    ? MAX_SET_AUTOPILOT_CONTINUATION_TIMEOUT_SECONDS
    : DEFAULT_SET_AUTOPILOT_CONTINUATION_TIMEOUT_SECONDS;

  return Number.isFinite(current) && current > 0
    ? Math.min(current, maximum)
    : maximum;
}

function playlistAssetIds(state: PlayerState): string[] {
  return [
    ...new Set(
      state.playlist
        .map((clip) => clip.assetId)
        .filter((assetId): assetId is string => Boolean(assetId)),
    ),
  ].slice(-200);
}

function continuationProviders(
  providers: string[] | undefined,
  run: CuratorRunStatus,
): string[] | undefined {
  const blockedProviderIds = continuationProviderBlockedIdSet(providers, run);

  if (!providers?.length || blockedProviderIds.size === 0) {
    return providers;
  }

  const nextProviders = providers.filter(
    (provider) => !blockedProviderIds.has(provider),
  );

  return nextProviders.length ? nextProviders : providers;
}

function continuationProviderBlockedIds(
  providers: string[] | undefined,
  run: CuratorRunStatus,
): string[] {
  return [...continuationProviderBlockedIdSet(providers, run)].sort();
}

function continuationProviderBlockedIdSet(
  providers: string[] | undefined,
  run: CuratorRunStatus,
): Set<string> {
  const providerSet = new Set(providers ?? []);
  const summary = recordFromUnknown(run.summary);
  const providerErrors = recordFromUnknown(summary?.provider_errors);

  if (!providerErrors) {
    return new Set();
  }

  const blocked = new Set<string>();

  for (const [key, value] of Object.entries(providerErrors)) {
    const providerId = providerIdFromProviderErrorKey(key);

    if (
      providerSet.has(providerId) &&
      providerHasHardGateError(providerId, value)
    ) {
      blocked.add(providerId);
    }
  }

  return blocked;
}

function providerIdFromProviderErrorKey(key: string): string {
  return key.toLowerCase().split(":")[0] ?? "";
}

function providerHasHardGateError(providerId: string, value: unknown): boolean {
  if (!NETWORK_PROVIDER_IDS.has(providerId)) {
    return false;
  }

  const message = String(value ?? "").toLowerCase();

  return HARD_PROVIDER_GATE_PATTERNS.some((pattern) =>
    message.includes(pattern),
  );
}
