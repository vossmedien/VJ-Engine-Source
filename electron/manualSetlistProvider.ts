import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  ManualSetlistStatus,
  TrackTimelineItem,
} from "./trackSourceContracts";

const MAX_SETLIST_TRACKS = 250;

export type ManualSetlistImportResult =
  | {
      ok: true;
      imported: number;
      skipped: number;
      status: ManualSetlistStatus;
    }
  | { ok: false; error: string };

export type ManualSetlistPositionResult =
  { ok: true; status: ManualSetlistStatus } | { ok: false; error: string };

type StoredSetlist = {
  activeIndex?: number;
  sourceLabel: string;
  tracks: TrackTimelineItem[];
  updatedAt: string;
};

type ParsedSetlistContext = {
  contextSource?: TrackTimelineItem["contextSource"];
  lyricsSummary?: string;
};

export class ManualSetlistProvider {
  private readonly runtimeRoot: string;

  constructor(runtimeRoot: string) {
    this.runtimeRoot = path.resolve(runtimeRoot);
  }

  status(): ManualSetlistStatus {
    const record = this.readStoredSetlist();
    const activeIndex = normalizedActiveIndex(
      record.activeIndex,
      record.tracks.length,
    );

    return {
      id: "manual-setlist",
      activeIndex,
      activeTrack:
        activeIndex === null ? null : (record.tracks[activeIndex] ?? null),
      configured: record.tracks.length > 0,
      count: record.tracks.length,
      sourceLabel: record.sourceLabel,
      tracks: record.tracks,
      updatedAt: record.updatedAt || undefined,
    };
  }

  importText(payload: unknown): ManualSetlistImportResult {
    const text = setlistTextFromPayload(payload);
    const sourceLabel = setlistLabelFromPayload(payload) || "Manual setlist";

    if (!text) {
      return { ok: false, error: "setlist_text_required" };
    }

    return this.replaceTracks(parseSetlistText(text), sourceLabel);
  }

  replaceTracks(
    tracks: TrackTimelineItem[],
    sourceLabel: string,
  ): ManualSetlistImportResult {
    const uniqueTracks = uniqueSetlistTracks(tracks).slice(
      0,
      MAX_SETLIST_TRACKS,
    );
    const skipped = Math.max(0, tracks.length - uniqueTracks.length);

    if (!uniqueTracks.length) {
      return { ok: false, error: "setlist_no_tracks" };
    }

    this.writeStoredSetlist({
      activeIndex: 0,
      sourceLabel,
      tracks: uniqueTracks,
      updatedAt: new Date().toISOString(),
    });

    return {
      ok: true,
      imported: uniqueTracks.length,
      skipped,
      status: this.status(),
    };
  }

  clear(): { ok: true; status: ManualSetlistStatus } {
    fs.rmSync(this.setlistPath(), { force: true });

    return { ok: true, status: this.status() };
  }

  setActiveTrack(payload: unknown): ManualSetlistPositionResult {
    const record = this.readStoredSetlist();
    const currentIndex = normalizedActiveIndex(
      record.activeIndex,
      record.tracks.length,
    );
    const nextIndex = nextActiveIndex(payload, record.tracks, currentIndex);

    if (!record.tracks.length) {
      return { ok: false, error: "setlist_no_tracks" };
    }

    if (nextIndex === null) {
      return { ok: false, error: "setlist_track_not_found" };
    }

    this.writeStoredSetlist({
      ...record,
      activeIndex: nextIndex,
      updatedAt: new Date().toISOString(),
    });

    return { ok: true, status: this.status() };
  }

  private readStoredSetlist(): StoredSetlist {
    try {
      const raw = fs.readFileSync(this.setlistPath(), "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredSetlist>;
      const tracks = Array.isArray(parsed.tracks)
        ? parsed.tracks.filter(isTrackTimelineItem)
        : [];

      return {
        activeIndex:
          normalizedActiveIndex(parsed.activeIndex, tracks.length) ?? 0,
        sourceLabel: parsed.sourceLabel || "",
        tracks,
        updatedAt: parsed.updatedAt || "",
      };
    } catch {
      return { activeIndex: 0, sourceLabel: "", tracks: [], updatedAt: "" };
    }
  }

  private writeStoredSetlist(record: StoredSetlist): void {
    fs.mkdirSync(this.runtimeRoot, { recursive: true });
    fs.writeFileSync(
      this.setlistPath(),
      `${JSON.stringify(record, null, 2)}\n`,
      { mode: 0o600 },
    );
  }

  private setlistPath(): string {
    return path.join(this.runtimeRoot, "manual-setlist.json");
  }
}

export function parseSetlistText(text: string): TrackTimelineItem[] {
  return text
    .split(/\r?\n/)
    .map((line) => parseSetlistLine(line))
    .filter((track): track is TrackTimelineItem => Boolean(track));
}

function parseSetlistLine(line: string): TrackTimelineItem | null {
  const sourceText = line.replace(/\s+/g, " ").trim();

  if (
    !sourceText ||
    sourceText.startsWith("#") ||
    sourceText.startsWith("//")
  ) {
    return null;
  }

  const spotifyTrackId = spotifyTrackIdFromText(sourceText);
  const bpm = bpmFromText(sourceText);
  const fields = sourceText.split("|").map((value) => value.trim());
  const parsed =
    fields.length >= 2 ? parsePipeFields(fields) : parseArtistTitle(sourceText);
  const title = parsed.title || `Spotify Track ${spotifyTrackId}`;

  return {
    id: `manual-${hashTrackSource(sourceText)}`,
    artists: parsed.artist ? [parsed.artist] : [],
    bpm,
    contextSource: parsed.contextSource,
    genre: parsed.genre,
    lyricsSummary: parsed.lyricsSummary,
    providerId: spotifyTrackId ? "spotify" : "manual-setlist",
    source: "setlist",
    sourceText: safeSetlistSourceText({
      bpm,
      contextSource: parsed.contextSource,
      genre: parsed.genre,
      lyricsSummary: parsed.lyricsSummary,
      rawSourceText: sourceText,
      spotifyTrackId,
      title,
      artist: parsed.artist,
    }),
    title,
    uri: spotifyTrackId ? `spotify:track:${spotifyTrackId}` : undefined,
  };
}

function parsePipeFields(fields: string[]): {
  artist: string;
  contextSource?: TrackTimelineItem["contextSource"];
  genre?: string;
  lyricsSummary?: string;
  title: string;
} {
  const context = parseContextField(fields[4] || summaryCandidate(fields[3]));

  return {
    title: cleanTrackText(fields[0]),
    artist: cleanTrackText(fields[1]),
    genre: cleanTrackText(fields[2]),
    contextSource: context.contextSource,
    lyricsSummary: context.lyricsSummary,
  };
}

function parseArtistTitle(sourceText: string): {
  artist: string;
  contextSource?: TrackTimelineItem["contextSource"];
  genre?: string;
  lyricsSummary?: string;
  title: string;
} {
  const cleanText = sourceText.replace(/\(?\b\d{2,3}(?:\.\d)?\s*bpm\)?/gi, "");
  const parts = cleanText.split(/\s+[–—-]\s+/).map((value) => value.trim());

  if (parts.length >= 2) {
    return {
      artist: cleanTrackText(parts[0]),
      title: cleanTrackText(parts.slice(1).join(" - ")),
    };
  }

  return { artist: "", title: cleanTrackText(cleanText) };
}

export function setlistTextFromPayload(payload: unknown): string {
  if (typeof payload === "string") {
    return payload;
  }

  return typeof (payload as { text?: unknown })?.text === "string"
    ? String((payload as { text: string }).text)
    : "";
}

export function setlistLabelFromPayload(payload: unknown): string {
  return typeof (payload as { label?: unknown })?.label === "string"
    ? cleanTrackText(String((payload as { label: string }).label))
    : "";
}

function uniqueSetlistTracks(tracks: TrackTimelineItem[]): TrackTimelineItem[] {
  const seen = new Set<string>();
  const unique: TrackTimelineItem[] = [];

  for (const track of tracks) {
    const key = track.uri || `${track.title}:${track.artists.join(",")}`;
    const normalizedKey = key.toLowerCase();

    if (seen.has(normalizedKey)) {
      continue;
    }

    seen.add(normalizedKey);
    unique.push(track);
  }

  return unique;
}

function nextActiveIndex(
  payload: unknown,
  tracks: TrackTimelineItem[],
  currentIndex: number | null,
): number | null {
  if (!tracks.length) {
    return null;
  }

  const record =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  const requestedIndex = numericIndex(record.index);
  const requestedTrackId =
    typeof record.trackId === "string" ? record.trackId.trim() : "";
  const direction =
    typeof record.direction === "string" ? record.direction.trim() : "";

  if (requestedIndex !== null) {
    return requestedIndex >= 0 && requestedIndex < tracks.length
      ? requestedIndex
      : null;
  }

  if (requestedTrackId) {
    const index = tracks.findIndex((track) => track.id === requestedTrackId);
    return index >= 0 ? index : null;
  }

  if (direction === "next") {
    return Math.min(tracks.length - 1, (currentIndex ?? 0) + 1);
  }

  if (direction === "previous") {
    return Math.max(0, (currentIndex ?? 0) - 1);
  }

  return currentIndex ?? 0;
}

function numericIndex(value: unknown): number | null {
  const index = Number(value);

  return Number.isInteger(index) ? index : null;
}

function normalizedActiveIndex(
  value: unknown,
  trackCount: number,
): number | null {
  const index = numericIndex(value);

  if (!trackCount || index === null) {
    return null;
  }

  return Math.min(trackCount - 1, Math.max(0, index));
}

function summaryCandidate(value: string | undefined): string {
  return /^\d{2,3}(?:\.\d)?\s*bpm$/i.test(value ?? "") ? "" : (value ?? "");
}

function parseContextField(value: string | undefined): ParsedSetlistContext {
  const cleaned = cleanContextSummary(value);

  if (!cleaned) {
    return {};
  }

  const lyrics = cleaned.match(
    /^(?:lyrics?|lyrics?\s+summary|lyrik|lyrik\s+zusammenfassung)\s*:\s*(.+)$/i,
  );
  const web = cleaned.match(
    /^(?:web|web\s+summary|metadata|metadata\s+summary|meta)\s*:\s*(.+)$/i,
  );
  const summary = cleaned.match(
    /^(?:summary|song\s+summary|kontext|mood|stimmung)\s*:\s*(.+)$/i,
  );
  const lyricsSummary = lyrics?.[1] ?? web?.[1] ?? summary?.[1] ?? cleaned;

  return {
    contextSource: web
      ? "web-summary"
      : lyrics
        ? "lyrics-summary"
        : "manual-summary",
    lyricsSummary: cleanContextSummary(lyricsSummary),
  };
}

function safeSetlistSourceText({
  artist,
  bpm,
  contextSource,
  genre,
  lyricsSummary,
  rawSourceText,
  spotifyTrackId,
  title,
}: {
  artist: string;
  bpm: number | undefined;
  contextSource?: TrackTimelineItem["contextSource"];
  genre?: string;
  lyricsSummary?: string;
  rawSourceText: string;
  spotifyTrackId: string;
  title: string;
}): string {
  if (!contextSource && !lyricsSummary && !spotifyTrackId) {
    return rawSourceText;
  }

  return [
    cleanTrackText(title),
    cleanTrackText(artist),
    cleanTrackText(genre),
    bpm ? `${bpm} BPM` : "",
    lyricsSummary
      ? `${contextSourceLabel(contextSource)}: ${lyricsSummary}`
      : "",
    spotifyTrackId ? `spotify:track:${spotifyTrackId}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
}

function contextSourceLabel(
  contextSource: TrackTimelineItem["contextSource"] | undefined,
): string {
  if (contextSource === "lyrics-summary") {
    return "Lyrics summary";
  }

  if (contextSource === "web-summary") {
    return "Web summary";
  }

  return "Summary";
}

function spotifyTrackIdFromText(text: string): string {
  const match = text.match(
    /(?:spotify:track:|open\.spotify\.com\/track\/)([A-Za-z0-9]+)/,
  );

  return match?.[1] ?? "";
}

function bpmFromText(text: string): number | undefined {
  const match = text.match(/\b(\d{2,3}(?:\.\d)?)\s*bpm\b/i);
  const bpm = Number(match?.[1]);

  return Number.isFinite(bpm) && bpm > 0 ? bpm : undefined;
}

function hashTrackSource(value: string): string {
  return crypto
    .createHash("sha1")
    .update(value.toLowerCase())
    .digest("hex")
    .slice(0, 14);
}

function cleanTrackText(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
}

function cleanContextSummary(value: string | undefined): string {
  return (value ?? "")
    .replace(
      /(?:spotify:track:|https?:\/\/open\.spotify\.com\/track\/)[A-Za-z0-9]+/gu,
      "",
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 520);
}

function isTrackTimelineItem(value: unknown): value is TrackTimelineItem {
  const record = value as Partial<TrackTimelineItem>;

  return Boolean(
    record &&
    typeof record.id === "string" &&
    typeof record.title === "string" &&
    Array.isArray(record.artists),
  );
}
