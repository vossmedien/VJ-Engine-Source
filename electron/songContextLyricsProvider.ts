import { updateTrackSongContextSummary } from "./songContextWorker";
import type { TrackSongContext } from "./trackSourceContracts";

const LRCLIB_API_URL = "https://lrclib.net/api";
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MIN_INTERVAL_MS = 300;
const DEFAULT_USER_AGENT =
  "VJEngine/0.1 (local VJ tool; https://vossmedien.de)";

export type SongContextLyricsOptions = {
  blocking?: boolean;
  enabled?: boolean;
  fetchImpl?: typeof fetch;
  maxLookups?: number;
  minIntervalMs?: number;
  timeoutMs?: number;
  userAgent?: string;
};

type LrclibRecording = {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
};

type CacheEntry = {
  summary: string;
  provider: "lrclib";
} | null;

type VisualTheme = {
  label: string;
  terms: string[];
};

const VISUAL_THEMES: VisualTheme[] = [
  {
    label: "movement and dance",
    terms: [
      "dance",
      "dancing",
      "move",
      "moving",
      "rhythm",
      "beat",
      "body",
      "tanzen",
      "bewegung",
      "takt",
    ],
  },
  {
    label: "night atmosphere",
    terms: [
      "night",
      "midnight",
      "dark",
      "shadow",
      "moon",
      "neon",
      "nacht",
      "dunkel",
      "schatten",
      "mond",
    ],
  },
  {
    label: "light and euphoric release",
    terms: [
      "light",
      "bright",
      "shine",
      "sun",
      "higher",
      "free",
      "freedom",
      "alive",
      "licht",
      "sonne",
      "frei",
      "leben",
    ],
  },
  {
    label: "intimacy and connection",
    terms: [
      "love",
      "heart",
      "touch",
      "kiss",
      "together",
      "hold",
      "liebe",
      "herz",
      "beruhr",
      "kuss",
      "zusammen",
    ],
  },
  {
    label: "tension and conflict",
    terms: [
      "fight",
      "fear",
      "pain",
      "fire",
      "break",
      "run",
      "war",
      "angst",
      "schmerz",
      "feuer",
      "kampf",
      "flieh",
    ],
  },
  {
    label: "city and urban motion",
    terms: [
      "city",
      "street",
      "road",
      "car",
      "train",
      "club",
      "stadt",
      "strasse",
      "auto",
      "zug",
    ],
  },
  {
    label: "nature and flowing space",
    terms: [
      "water",
      "ocean",
      "river",
      "rain",
      "sky",
      "forest",
      "wind",
      "wasser",
      "meer",
      "regen",
      "himmel",
      "wald",
    ],
  },
  {
    label: "memory and passing time",
    terms: [
      "remember",
      "memory",
      "yesterday",
      "time",
      "again",
      "past",
      "erinner",
      "gestern",
      "zeit",
      "wieder",
      "vergangen",
    ],
  },
];

export class SongContextLyricsEnricher {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly pending = new Map<string, Promise<CacheEntry>>();
  private lastRequestAt = 0;

  async enrich(
    contexts: TrackSongContext[],
    options: SongContextLyricsOptions = {},
  ): Promise<TrackSongContext[]> {
    if (!lyricsProviderEnabled(options)) {
      return contexts;
    }

    const nextContexts = [...contexts];
    let remainingLookups = maxLookups(options.maxLookups);

    for (const [index, context] of contexts.entries()) {
      if (!shouldLookupLyrics(context)) {
        continue;
      }

      const key = cacheKey(context);
      const hasCachedResult = this.cache.has(key);
      const hasPendingRequest = this.pending.has(key);
      if (!hasCachedResult && !hasPendingRequest && remainingLookups <= 0) {
        continue;
      }
      if (!hasCachedResult && !hasPendingRequest) {
        remainingLookups -= 1;
      }

      const lookup = this.lookup(context, options);
      if (!hasCachedResult && options.blocking === false) {
        void lookup;
        continue;
      }

      const result = await lookup;
      if (!result) {
        continue;
      }

      nextContexts[index] = updateTrackSongContextSummary(context, {
        contextSource: "lyrics-summary",
        contextSummary: result.summary,
        lyricsProvider: result.provider,
      });
    }

    return nextContexts;
  }

  private async lookup(
    context: TrackSongContext,
    options: SongContextLyricsOptions,
  ): Promise<CacheEntry> {
    const key = cacheKey(context);
    if (this.cache.has(key)) {
      return this.cache.get(key) ?? null;
    }

    const existing = this.pending.get(key);
    if (existing) {
      return existing;
    }

    const request = this.fetchAndSummarize(context, options).finally(() => {
      this.pending.delete(key);
    });
    this.pending.set(key, request);
    return request;
  }

  private async fetchAndSummarize(
    context: TrackSongContext,
    options: SongContextLyricsOptions,
  ): Promise<CacheEntry> {
    try {
      const recording = await this.fetchRecording(context, options);
      const summary = recording
        ? summarizeLyricsVisualContext(recording)
        : null;
      const result = summary ? { provider: "lrclib" as const, summary } : null;
      this.cache.set(cacheKey(context), result);
      return result;
    } catch {
      this.cache.set(cacheKey(context), null);
      return null;
    }
  }

  private async fetchRecording(
    context: TrackSongContext,
    options: SongContextLyricsOptions,
  ): Promise<LrclibRecording | null> {
    if (context.album && context.durationMs) {
      const exactUrl = new URL(`${LRCLIB_API_URL}/get-cached`);
      setCommonQuery(exactUrl, context);
      exactUrl.searchParams.set("album_name", context.album);
      exactUrl.searchParams.set(
        "duration",
        String(Math.round(context.durationMs / 1_000)),
      );
      const exact = await this.request(exactUrl, options, true);
      if (isMatchingRecording(context, exact)) {
        return exact;
      }
    }

    const searchUrl = new URL(`${LRCLIB_API_URL}/search`);
    setCommonQuery(searchUrl, context);
    const result = await this.request(searchUrl, options, false);
    const candidates = Array.isArray(result) ? result : [];
    return (
      candidates.find((candidate) => isMatchingRecording(context, candidate)) ??
      null
    );
  }

  private async request(
    url: URL,
    options: SongContextLyricsOptions,
    allowNotFound: true,
  ): Promise<LrclibRecording | null>;
  private async request(
    url: URL,
    options: SongContextLyricsOptions,
    allowNotFound: false,
  ): Promise<LrclibRecording[]>;
  private async request(
    url: URL,
    options: SongContextLyricsOptions,
    allowNotFound: boolean,
  ): Promise<LrclibRecording | LrclibRecording[] | null> {
    await this.waitForRateLimit(options.minIntervalMs);
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );

    try {
      const response = await (options.fetchImpl ?? fetch)(url, {
        headers: {
          accept: "application/json",
          "user-agent":
            options.userAgent ||
            process.env.VJ_ENGINE_LRCLIB_USER_AGENT ||
            DEFAULT_USER_AGENT,
        },
        signal: controller.signal,
      });

      if (allowNotFound && response.status === 404) {
        return null;
      }
      if (!response.ok) {
        throw new Error(`lrclib_${response.status}`);
      }

      return (await response.json()) as LrclibRecording | LrclibRecording[];
    } finally {
      clearTimeout(timer);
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

const defaultEnricher = new SongContextLyricsEnricher();

export function enrichTrackSongContextsWithLyrics(
  contexts: TrackSongContext[],
  options: SongContextLyricsOptions = {},
): Promise<TrackSongContext[]> {
  return defaultEnricher.enrich(contexts, options);
}

export function lyricsProviderEnabled(
  options: Pick<SongContextLyricsOptions, "enabled"> = {},
): boolean {
  return (
    options.enabled ??
    process.env.VJ_ENGINE_LYRICS_PROVIDER?.trim().toLowerCase() === "lrclib"
  );
}

export function summarizeLyricsVisualContext(
  recording: Pick<
    LrclibRecording,
    "instrumental" | "plainLyrics" | "syncedLyrics"
  >,
): string | null {
  if (recording.instrumental) {
    return "Instrumental track with no lyric text; use rhythm, arrangement, and track metadata for visual direction";
  }

  const rawLyrics =
    recording.plainLyrics?.trim() ||
    recording.syncedLyrics?.replace(/\[[^\]]+\]/gu, " ").trim() ||
    "";
  if (!rawLyrics) {
    return null;
  }

  const normalized = normalizeText(rawLyrics.slice(0, 100_000));
  const rankedThemes = VISUAL_THEMES.map((theme) => ({
    label: theme.label,
    score: theme.terms.reduce(
      (total, term) => total + countTerm(normalized, term),
      0,
    ),
  }))
    .filter((theme) => theme.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 3)
    .map((theme) => theme.label);
  const themes = rankedThemes.length
    ? joinLabels(rankedThemes)
    : "abstract narrative and vocal movement";
  const lines = rawLyrics
    .split(/\r?\n/gu)
    .map((line) => normalizeText(line.replace(/\[[^\]]+\]/gu, " ")))
    .filter(Boolean);
  const uniqueLineRatio = lines.length ? new Set(lines).size / lines.length : 1;
  const structure =
    lines.length >= 6 && uniqueLineRatio < 0.82
      ? "refrain-led structure"
      : "narrative structure";
  const wordCount = normalized ? normalized.split(" ").length : 0;
  const density =
    wordCount < 100
      ? "sparse lyrical density"
      : wordCount > 320
        ? "dense lyrical flow"
        : "medium lyrical density";

  return `Lyrics-derived visual themes: ${themes}; ${structure} with ${density}`;
}

function setCommonQuery(url: URL, context: TrackSongContext): void {
  url.searchParams.set("track_name", context.title);
  url.searchParams.set("artist_name", context.artist);
}

function isMatchingRecording(
  context: TrackSongContext,
  recording: LrclibRecording | null | undefined,
): recording is LrclibRecording {
  if (!recording) {
    return false;
  }

  const titleMatches =
    normalizeText(recording.trackName ?? "") === normalizeText(context.title);
  const expectedArtist = normalizeText(context.artist);
  const actualArtist = normalizeText(recording.artistName ?? "");
  const artistMatches = Boolean(
    expectedArtist &&
    actualArtist &&
    (expectedArtist === actualArtist ||
      expectedArtist.includes(actualArtist) ||
      actualArtist.includes(expectedArtist)),
  );
  const durationMatches =
    !context.durationMs ||
    !recording.duration ||
    Math.abs(recording.duration - context.durationMs / 1_000) <= 5;

  return titleMatches && artistMatches && durationMatches;
}

function shouldLookupLyrics(context: TrackSongContext): boolean {
  return Boolean(
    context.title &&
    context.artist &&
    !context.lyricsSummary &&
    context.contextSource === "metadata",
  );
}

function maxLookups(value: number | undefined): number {
  const candidate = Number(value ?? process.env.VJ_ENGINE_LYRICS_MAX_LOOKUPS);
  return Number.isFinite(candidate)
    ? Math.min(5, Math.max(0, Math.round(candidate)))
    : 1;
}

function cacheKey(context: TrackSongContext): string {
  return [
    normalizeText(context.title),
    normalizeText(context.artist),
    normalizeText(context.album ?? ""),
    Math.round((context.durationMs ?? 0) / 1_000),
  ].join(":");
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

function countTerm(value: string, term: string): number {
  if (!value || !term) {
    return 0;
  }
  const pattern = ` ${value} `;
  const needle = ` ${term} `;
  let count = 0;
  let index = 0;
  while ((index = pattern.indexOf(needle, index)) >= 0) {
    count += 1;
    index += needle.length;
  }
  return count;
}

function joinLabels(labels: string[]): string {
  if (labels.length <= 1) {
    return labels[0] ?? "abstract narrative and vocal movement";
  }
  return `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
