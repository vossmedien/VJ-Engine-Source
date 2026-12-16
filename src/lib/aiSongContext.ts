export type AiSongContext = {
  artist?: string;
  enabled: boolean;
  genre?: string;
  summary: string;
  title?: string;
  source?: "summary" | "lyrics" | "web" | "track" | "live";
};

export const EMPTY_AI_SONG_CONTEXT: AiSongContext = {
  enabled: false,
  summary: "",
  source: "summary",
};

const MAX_SONG_CONTEXT_LENGTH = 520;
const MAX_TRACK_FIELD_LENGTH = 120;

export function cleanSongContextSummary(context: AiSongContext): string {
  if (!context.enabled) {
    return "";
  }

  return context.summary
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SONG_CONTEXT_LENGTH);
}

export function songContextPrompt(context: AiSongContext): string {
  const summary = cleanSongContextSummary(context);
  const track = cleanTrackContext(context);
  const summaryLabel = songContextSummaryLabel(context);

  if (!summary && !track.length) {
    return "";
  }

  return [
    "Song/Lyrics context:",
    ...track,
    summary ? `${summaryLabel}: ${summary}.` : "",
    "Use it only as mood, story, color, and scene direction.",
    "Do not quote lyrics, render lyric text, or show karaoke overlays.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function songContextSearchTerm(context: AiSongContext): string {
  const summary = cleanSongContextSummary(context);
  const track = cleanTrackContext(context);

  if (!summary && !track.length) {
    return "";
  }

  const prefix = songContextSearchPrefix(context);

  return `${prefix} ${[...track, summary].filter(Boolean).join(" ")}`;
}

function songContextSummaryLabel(context: AiSongContext): string {
  if (context.source === "lyrics") {
    return "Lyrics summary";
  }

  if (context.source === "live") {
    return "Live song/lyrics summary";
  }

  if (context.source === "web") {
    return "Web/metadata summary";
  }

  if (context.source === "track") {
    return "Track mood summary";
  }

  return "Summary";
}

function songContextSearchPrefix(context: AiSongContext): string {
  if (context.source === "lyrics") {
    return "song lyrics mood";
  }

  if (context.source === "live") {
    return "live track lyrics mood";
  }

  if (context.source === "web") {
    return "web metadata song mood";
  }

  if (context.source === "track") {
    return "song track mood";
  }

  return "song mood";
}

export function buildAiTrackContext({
  bpm,
  genre,
  songContext,
}: {
  bpm?: number | null;
  genre: string;
  songContext: AiSongContext;
}): Record<string, string | number | undefined> {
  const summary = cleanSongContextSummary(songContext);
  const track = cleanTrackContextFields(songContext);
  const normalizedGenre = track.genre || genre.trim();
  const hasTrackMetadata = Boolean(track.title || track.artist || track.genre);
  const source = songContext.source ?? "summary";
  const contextSource =
    source === "live"
      ? "live"
      : source === "web" && summary
        ? "web-summary"
        : source === "lyrics" && summary
          ? "lyrics-summary"
          : summary
            ? "manual-summary"
            : hasTrackMetadata
              ? "metadata"
              : undefined;

  return {
    artist: track.artist || undefined,
    bpm: typeof bpm === "number" && Number.isFinite(bpm) ? bpm : undefined,
    contextSource,
    genre: normalizedGenre || undefined,
    lyricsSummary: summary || undefined,
    title: track.title || undefined,
  };
}

function cleanTrackContext(context: AiSongContext): string[] {
  const track = cleanTrackContextFields(context);

  return [
    track.title ? `Track: ${track.title}.` : "",
    track.artist ? `Artist: ${track.artist}.` : "",
    track.genre ? `Genre: ${track.genre}.` : "",
  ].filter(Boolean);
}

function cleanTrackContextFields(context: AiSongContext): {
  artist: string;
  genre: string;
  title: string;
} {
  if (!context.enabled || context.source !== "track") {
    return { artist: "", genre: "", title: "" };
  }

  return {
    artist: cleanTrackField(context.artist),
    genre: cleanTrackField(context.genre),
    title: cleanTrackField(context.title),
  };
}

function cleanTrackField(value: string | undefined): string {
  return (value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TRACK_FIELD_LENGTH);
}
