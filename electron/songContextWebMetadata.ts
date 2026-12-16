import { updateTrackSongContextSummary } from "./songContextWorker";
import type { TrackSongContext } from "./trackSourceContracts";

const MUSICBRAINZ_RECORDING_URL = "https://musicbrainz.org/ws/2/recording/";
const DEFAULT_USER_AGENT = "VJEngine/0.1 (private local party visual tool)";
const DEFAULT_TIMEOUT_MS = 2_500;
const DEFAULT_MIN_INTERVAL_MS = 1_050;

export type SongContextWebMetadataOptions = {
  enabled?: boolean;
  fetchImpl?: typeof fetch;
  maxLookups?: number;
  minIntervalMs?: number;
  timeoutMs?: number;
  userAgent?: string;
};

type MusicBrainzRecording = {
  title?: string;
  disambiguation?: string;
  score?: number | string;
  "artist-credit"?: Array<{ name?: string; artist?: { name?: string } }>;
  releases?: Array<{
    title?: string;
    date?: string;
    country?: string;
    "release-group"?: {
      "primary-type"?: string;
      "secondary-types"?: string[];
    };
  }>;
  tags?: Array<{ name?: string }>;
};

type MusicBrainzRecordingResponse = {
  recordings?: MusicBrainzRecording[];
};

type CacheEntry = string | null;

export class SongContextWebMetadataEnricher {
  private readonly cache = new Map<string, CacheEntry>();
  private lastRequestAt = 0;

  async enrich(
    contexts: TrackSongContext[],
    options: SongContextWebMetadataOptions = {},
  ): Promise<TrackSongContext[]> {
    if (!webMetadataEnabled(options)) {
      return contexts;
    }

    const nextContexts = [...contexts];
    const candidates = contexts
      .map((context, index) => ({ context, index }))
      .filter(({ context }) => shouldLookupWebMetadata(context))
      .slice(0, maxLookups(options.maxLookups));

    for (const { context, index } of candidates) {
      const summary = await this.lookup(context, options);

      if (!summary) {
        continue;
      }

      nextContexts[index] = updateTrackSongContextSummary(context, {
        contextSource: "web-summary",
        contextSummary: summary,
      });
    }

    return nextContexts;
  }

  private async lookup(
    context: TrackSongContext,
    options: SongContextWebMetadataOptions,
  ): Promise<string | null> {
    const key = cacheKey(context);

    if (this.cache.has(key)) {
      return this.cache.get(key) ?? null;
    }

    await this.waitForRateLimit(options.minIntervalMs);

    try {
      const response = await fetchMusicBrainzRecording(context, options);
      const summary = summarizeMusicBrainzResponse(context, response);
      this.cache.set(key, summary);
      return summary;
    } catch {
      this.cache.set(key, null);
      return null;
    }
  }

  private async waitForRateLimit(
    minIntervalMs: number | undefined,
  ): Promise<void> {
    const intervalMs = minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    const waitMs = Math.max(0, this.lastRequestAt + intervalMs - Date.now());

    if (waitMs > 0) {
      await delay(waitMs);
    }

    this.lastRequestAt = Date.now();
  }
}

const defaultEnricher = new SongContextWebMetadataEnricher();

export function enrichTrackSongContextsWithWebMetadata(
  contexts: TrackSongContext[],
  options: SongContextWebMetadataOptions = {},
): Promise<TrackSongContext[]> {
  return defaultEnricher.enrich(contexts, options);
}

export function webMetadataEnabled(
  options: Pick<SongContextWebMetadataOptions, "enabled"> = {},
): boolean {
  return options.enabled ?? process.env.VJ_ENGINE_SONG_WEB_METADATA === "1";
}

async function fetchMusicBrainzRecording(
  context: TrackSongContext,
  options: SongContextWebMetadataOptions,
): Promise<MusicBrainzRecordingResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );

  try {
    const url = new URL(MUSICBRAINZ_RECORDING_URL);
    url.searchParams.set("fmt", "json");
    url.searchParams.set("limit", "3");
    url.searchParams.set("query", musicBrainzQuery(context));

    const response = await fetchImpl(url, {
      headers: {
        accept: "application/json",
        "user-agent":
          options.userAgent ||
          process.env.VJ_ENGINE_MUSICBRAINZ_USER_AGENT ||
          DEFAULT_USER_AGENT,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`musicbrainz_${response.status}`);
    }

    return (await response.json()) as MusicBrainzRecordingResponse;
  } finally {
    clearTimeout(timer);
  }
}

function summarizeMusicBrainzResponse(
  context: TrackSongContext,
  response: MusicBrainzRecordingResponse,
): string | null {
  const recording = bestRecording(context, response.recordings ?? []);

  if (!recording) {
    return null;
  }

  const release = recording.releases?.[0];
  const releaseType = release?.["release-group"]?.["primary-type"];
  const secondaryTypes = release?.["release-group"]?.["secondary-types"] ?? [];
  const tags = safeTags(recording.tags);
  const parts = [
    recording.disambiguation,
    release?.title ? `release ${release.title}` : "",
    releaseType,
    ...secondaryTypes,
    release?.date ? `released ${release.date.slice(0, 4)}` : "",
    release?.country ? `country ${release.country}` : "",
    ...tags,
  ].filter(Boolean);

  return cleanWebSummary(
    parts.length
      ? `Web metadata: ${parts.join(", ")}`
      : `Web metadata confirms ${context.title} by ${context.artist}`,
  );
}

function bestRecording(
  context: TrackSongContext,
  recordings: MusicBrainzRecording[],
): MusicBrainzRecording | null {
  const normalizedTitle = normalizeText(context.title);
  const normalizedArtist = normalizeText(context.artist);

  return (
    recordings.find((recording) => {
      const titleMatches =
        normalizeText(recording.title ?? "") === normalizedTitle;
      const artists = recordingArtists(recording);
      const artistMatches =
        !normalizedArtist ||
        artists.some(
          (artist) =>
            normalizedArtist.includes(artist) ||
            artist.includes(normalizedArtist),
        );

      return titleMatches && artistMatches;
    }) ??
    recordings[0] ??
    null
  );
}

function recordingArtists(recording: MusicBrainzRecording): string[] {
  return (recording["artist-credit"] ?? [])
    .map((credit) => credit.artist?.name ?? credit.name ?? "")
    .map(normalizeText)
    .filter(Boolean);
}

function safeTags(tags: MusicBrainzRecording["tags"]): string[] {
  return (tags ?? [])
    .map((tag) => tag.name ?? "")
    .map((tag) => tag.replace(/[^a-zA-Z0-9 äöüÄÖÜß-]/gu, " ").trim())
    .filter((tag) => tag.length >= 3 && tag.length <= 40)
    .slice(0, 4);
}

function musicBrainzQuery(context: TrackSongContext): string {
  const artist = context.artist ? ` AND artist:${quote(context.artist)}` : "";
  return `recording:${quote(context.title)}${artist}`;
}

function quote(value: string): string {
  return `"${value.replace(/["\\]/gu, " ").trim()}"`;
}

function shouldLookupWebMetadata(context: TrackSongContext): boolean {
  return Boolean(
    context.title &&
    !context.lyricsSummary &&
    context.contextSource === "metadata",
  );
}

function maxLookups(value: number | undefined): number {
  const candidate = Number(value ?? process.env.VJ_ENGINE_SONG_WEB_MAX_LOOKUPS);

  return Number.isFinite(candidate)
    ? Math.min(10, Math.max(0, Math.round(candidate)))
    : 5;
}

function cacheKey(context: TrackSongContext): string {
  return `${normalizeText(context.title)}:${normalizeText(context.artist)}`;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
}

function cleanWebSummary(value: string): string {
  return value.replace(/\s+/gu, " ").trim().slice(0, 360);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
