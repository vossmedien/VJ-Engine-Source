import type { EventModePresetId } from "./aiVideoJobs";
import type { TrackPregenerationRunRequest } from "./trackPregenerationQueue";

const eventPresetIds = new Set<EventModePresetId>([
  "open",
  "party",
  "techno",
  "crowd",
  "laser",
  "dancer",
  "retro",
  "club",
  "rap",
  "yoga",
  "ambient",
  "nature",
  "dinner",
]);

export function trackAutopreloadRequestFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): TrackPregenerationRunRequest {
  const includeAi =
    env.VJ_ENGINE_TRACK_PREGEN_INCLUDE_AI === "1" &&
    env.VJ_ENGINE_TRACK_PREGEN_AI_CONFIRMED === "1";

  return {
    aiPresetIds: presetListEnv(env.VJ_ENGINE_TRACK_PREGEN_AI_PRESETS),
    aiSeconds: clampInt(env.VJ_ENGINE_TRACK_PREGEN_AI_SECONDS, 3, 12, 8),
    confirmedCost: includeAi,
    discoveryMaxDownloads: clampInt(
      env.VJ_ENGINE_TRACK_PREGEN_MAX_DOWNLOADS,
      1,
      6,
      3,
    ),
    discoveryMaxDurationSeconds: clampInt(
      env.VJ_ENGINE_TRACK_PREGEN_MAX_DURATION_SECONDS,
      15,
      1800,
      420,
    ),
    discoveryMinDurationSeconds: clampInt(
      env.VJ_ENGINE_TRACK_PREGEN_MIN_DURATION_SECONDS,
      8,
      600,
      45,
    ),
    discoveryMinQualityScore: clampQuality(
      env.VJ_ENGINE_TRACK_PREGEN_MIN_QUALITY_SCORE,
    ),
    discoveryPerQueryLimit: clampInt(
      env.VJ_ENGINE_TRACK_PREGEN_PER_QUERY_LIMIT,
      2,
      20,
      4,
    ),
    discoveryProviders: listEnv(env.VJ_ENGINE_TRACK_PREGEN_PROVIDERS, [
      "youtube",
    ]),
    discoveryRejectTags: listEnv(env.VJ_ENGINE_TRACK_PREGEN_REJECT_TAGS, [
      "static",
      "visualizer",
      "slideshow",
      "image",
      "photo",
    ]),
    discoveryTargetCount: clampInt(
      env.VJ_ENGINE_TRACK_PREGEN_TARGET_COUNT,
      1,
      6,
      1,
    ),
    includeAi,
    includeDiscovery: env.VJ_ENGINE_TRACK_PREGEN_DISCOVERY === "1",
    maxTracks: clampInt(env.VJ_ENGINE_TRACK_PREGEN_MAX_TRACKS, 1, 10, 5),
    mock: !includeAi,
    useWebMetadata: env.VJ_ENGINE_TRACK_PREGEN_WEB_METADATA === "1",
  };
}

export function shouldStartTrackAutopreload(
  request: TrackPregenerationRunRequest,
): boolean {
  return Boolean(request.includeAi || request.includeDiscovery !== false);
}

function clampQuality(value: unknown): number {
  const candidate = Number(value);

  return Number.isFinite(candidate)
    ? Math.min(0.95, Math.max(0, candidate))
    : 0.35;
}

function clampInt(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const candidate = Number(value);

  return Number.isFinite(candidate)
    ? Math.min(max, Math.max(min, Math.round(candidate)))
    : fallback;
}

function listEnv(value: unknown, fallback: string[]): string[] {
  if (typeof value !== "string") {
    return fallback;
  }

  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  return items.length ? items : fallback;
}

function presetListEnv(value: unknown): EventModePresetId[] {
  const presets = listEnv(value, ["club"]).filter(
    (item): item is EventModePresetId =>
      eventPresetIds.has(item as EventModePresetId),
  );

  return presets.length ? presets : ["club"];
}
