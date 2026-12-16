export function isVisualStyle(value: unknown): value is string {
  return (
    typeof value === "string" &&
    [
      "techno",
      "house",
      "minimal",
      "rave",
      "abstract",
      "dancer",
      "equalizer",
      "tunnel",
      "laser",
      "crowd",
    ].includes(value)
  );
}

type QueueState = {
  activeLayer?: unknown;
  layers?: Record<string, { clipId?: unknown }>;
  playlist?: Array<{ assetId?: unknown; id?: unknown; source?: unknown }>;
  selectedClipId?: unknown;
};

export function queueNextTarget(
  playerState: unknown,
  clipId: string,
): { beforeClipId: string | null } | null {
  const state = playerState as QueueState;
  const playlist = Array.isArray(state.playlist) ? state.playlist : [];
  const clipIds = playlist
    .filter((clip) => clip.source !== "diagnostic" && isSafeClipId(clip.id))
    .map((clip) => String(clip.id));

  if (!clipIds.includes(clipId)) {
    return null;
  }

  const activeClipId = activeQueueClipId(state, clipIds);

  if (!activeClipId || activeClipId === clipId) {
    return { beforeClipId: null };
  }

  const withoutClip = clipIds.filter((id) => id !== clipId);
  const activeIndex = withoutClip.indexOf(activeClipId);
  const beforeClipId =
    activeIndex >= 0 ? (withoutClip[activeIndex + 1] ?? null) : null;

  return { beforeClipId };
}

export function playlistHasClip(playerState: unknown, clipId: string): boolean {
  const playlist = (playerState as QueueState).playlist;

  if (!Array.isArray(playlist)) {
    return false;
  }

  return playlist.some(
    (clip) => clip.source !== "diagnostic" && clip.id === clipId,
  );
}

export function playlistClipIdsForAsset(
  playerState: unknown,
  assetId: string,
): string[] {
  const playlist = (playerState as QueueState).playlist;

  if (!Array.isArray(playlist)) {
    return [];
  }

  return playlist
    .filter(
      (clip) =>
        clip.source !== "diagnostic" &&
        isSafeClipId(clip.id) &&
        (clip.id === assetId || clip.assetId === assetId),
    )
    .map((clip) => String(clip.id));
}

export function isSafeId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9-]{2,40}$/.test(value);
}

export function isSafeClipId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 2 &&
    value.length <= 120 &&
    /^[a-zA-Z0-9_.:-]+$/.test(value)
  );
}

export function isSafeAssetId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{3,96}$/.test(value);
}

export function isPartyMode(value: unknown): value is string {
  return value === "offline" || value === "safe" || value === "lowResource";
}

export type RemoteSchedulerTrackContext = {
  id: string;
  trackId?: string;
  providerId?: "playlist-curator" | "spotify" | "manual-setlist" | "shazamkit";
  source?: "current" | "queue" | "setlist" | "recognized";
  position?: number;
  title: string;
  artist?: string;
  bpm?: number;
  genre?: string;
  durationMs?: number;
  progressMs?: number;
  isPlaying?: boolean;
  contextSummary?: string;
  lyricsSummary?: string;
  contextSource?:
    "manual-summary" | "lyrics-summary" | "web-summary" | "metadata" | "live";
  searchTerm?: string;
};

export function normalizeRemoteTrackContext(
  value: unknown,
): RemoteSchedulerTrackContext | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const candidate = value as Record<string, unknown>;
  const title = cleanTrackContextText(candidate.title, 140);

  if (!title) {
    return null;
  }

  const id = cleanTrackContextText(candidate.id, 140) ?? `track:${title}`;
  const trackId = cleanTrackContextText(candidate.trackId, 140);
  const providerId = cleanTrackProviderId(candidate.providerId);
  const source = cleanTrackSource(candidate.source);
  const position = cleanNonNegativeInteger(candidate.position);
  const artist = cleanTrackContextText(candidate.artist, 140);
  const bpm = cleanTrackContextBpm(candidate.bpm);
  const genre = cleanTrackContextText(candidate.genre, 80);
  const durationMs = cleanPositiveInteger(candidate.durationMs);
  const progressMs = cleanNonNegativeInteger(candidate.progressMs);
  const contextSummary = cleanTrackContextText(candidate.contextSummary, 520);
  const lyricsSummary = cleanTrackContextText(candidate.lyricsSummary, 520);
  const contextSource = cleanContextSource(candidate.contextSource);
  const searchTerm = cleanTrackContextText(candidate.searchTerm, 260);

  return {
    id,
    title,
    ...(trackId ? { trackId } : {}),
    ...(providerId ? { providerId } : {}),
    ...(source ? { source } : {}),
    ...(position !== null ? { position } : {}),
    ...(artist ? { artist } : {}),
    ...(bpm ? { bpm } : {}),
    ...(genre ? { genre } : {}),
    ...(durationMs !== null ? { durationMs } : {}),
    ...(progressMs !== null ? { progressMs } : {}),
    ...(typeof candidate.isPlaying === "boolean"
      ? { isPlaying: candidate.isPlaying }
      : {}),
    ...(contextSummary ? { contextSummary } : {}),
    ...(lyricsSummary ? { lyricsSummary } : {}),
    ...(contextSource ? { contextSource } : {}),
    ...(searchTerm ? { searchTerm } : {}),
  };
}

function cleanTrackProviderId(
  value: unknown,
): RemoteSchedulerTrackContext["providerId"] | null {
  return value === "spotify" ||
    value === "manual-setlist" ||
    value === "shazamkit"
    ? value
    : null;
}

function cleanTrackSource(
  value: unknown,
): RemoteSchedulerTrackContext["source"] | null {
  return value === "current" ||
    value === "queue" ||
    value === "setlist" ||
    value === "recognized"
    ? value
    : null;
}

function cleanContextSource(
  value: unknown,
): RemoteSchedulerTrackContext["contextSource"] | null {
  return value === "manual-summary" ||
    value === "lyrics-summary" ||
    value === "web-summary" ||
    value === "metadata" ||
    value === "live"
    ? value
    : null;
}

function cleanTrackContextBpm(value: unknown): number | null {
  const bpm = Number(value);

  return Number.isFinite(bpm) && bpm > 0 ? Math.round(bpm * 10) / 10 : null;
}

function cleanPositiveInteger(value: unknown): number | null {
  const candidate = Number(value);

  return Number.isFinite(candidate) && candidate > 0
    ? Math.round(candidate)
    : null;
}

function cleanNonNegativeInteger(value: unknown): number | null {
  const candidate = Number(value);

  return Number.isFinite(candidate) && candidate >= 0
    ? Math.round(candidate)
    : null;
}

export function clamp01(value: number): number {
  return clampNumber(value, 0, 1);
}

export function clampNumber(value: unknown, min: number, max: number): number {
  const candidate = Number(value);

  if (!Number.isFinite(candidate)) {
    return min;
  }

  return Math.min(max, Math.max(min, candidate));
}

function activeQueueClipId(
  state: QueueState,
  clipIds: string[],
): string | null {
  const activeLayer = String(state.activeLayer ?? "");
  const layerClipId = state.layers?.[activeLayer]?.clipId;

  if (isSafeClipId(layerClipId) && clipIds.includes(layerClipId)) {
    return layerClipId;
  }

  return isSafeClipId(state.selectedClipId) &&
    clipIds.includes(state.selectedClipId)
    ? state.selectedClipId
    : (clipIds[0] ?? null);
}

function cleanTrackContextText(
  value: unknown,
  maxLength: number,
): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const cleaned = stripControlCharacters(value).trim();

  return cleaned ? cleaned.slice(0, maxLength) : null;
}

function stripControlCharacters(value: string): string {
  return Array.from(value, (char) => {
    const code = char.charCodeAt(0);
    return code <= 31 || code === 127 ? " " : char;
  }).join("");
}
