import type {
  CuratorLiveSourceStatus,
  ManualSetlistStatus,
  PlaybackTrackSourceStatus,
  TrackSongContext,
  TrackTimelineItem,
} from "./trackSourceContracts";

const MAX_TRACK_CONTEXTS = 250;

export function buildTrackSongContexts({
  fallbackTrack,
  manualSetlist,
  liveSource,
  playbackSources = [],
}: {
  fallbackTrack?: TrackTimelineItem | null;
  manualSetlist: ManualSetlistStatus;
  liveSource: CuratorLiveSourceStatus;
  playbackSources?: PlaybackTrackSourceStatus[];
}): TrackSongContext[] {
  const manualTracks = activeManualSetlistTracks(manualSetlist);
  const hasAuthorityAnnotations = playbackSources.some(
    (source) =>
      Object.prototype.hasOwnProperty.call(source, "authoritative") ||
      Object.prototype.hasOwnProperty.call(source, "selected"),
  );
  const directSource = hasAuthorityAnnotations
    ? playbackSources.find((source) => source.authoritative)
    : playbackSources.find((source) =>
        Boolean(source.connected && source.currentTrack),
      );
  const authoritativeCurrent = directSource
    ? directSource.currentTrack
    : liveSource.currentTrack;
  const authoritativeUpcoming = directSource
    ? [
        ...(directSource.loadedTracks ?? []).filter(
          (track) => track.id !== directSource.currentTrack?.id,
        ),
        ...directSource.upcomingTracks,
      ]
    : liveSource.upcomingTracks;

  return uniqueTracks([
    authoritativeCurrent,
    ...(!authoritativeCurrent && fallbackTrack ? [fallbackTrack] : []),
    ...authoritativeUpcoming,
    ...manualTracks,
  ])
    .map((track, position) => trackToSongContext(track, position))
    .filter((context): context is TrackSongContext => Boolean(context))
    .slice(0, MAX_TRACK_CONTEXTS);
}

export function updateTrackSongContextSummary(
  context: TrackSongContext,
  options: {
    contextSource: TrackSongContext["contextSource"];
    contextSummary: string;
    lyricsProvider?: TrackSongContext["lyricsProvider"];
  },
): TrackSongContext {
  const contextSummary = cleanContextSummary(options.contextSummary);

  if (!contextSummary) {
    return context;
  }

  return {
    ...context,
    contextSource: options.contextSource,
    contextSummary,
    ...(options.lyricsProvider
      ? { lyricsProvider: options.lyricsProvider }
      : {}),
    lyricsSummary:
      options.contextSource === "metadata"
        ? context.lyricsSummary
        : contextSummary,
    searchTerm: contextSearchTermFromParts({
      artist: context.artist,
      bpm: context.bpm,
      contextSummary,
      genre: context.genre,
      musicalKey: context.musicalKey,
      remix: context.remix,
      title: context.title,
    }),
    summary: songContextSummaryText({
      artist: context.artist,
      bpm: context.bpm,
      contextSource: options.contextSource,
      contextSummary,
      genre: context.genre,
      lyricsSummary:
        options.contextSource === "lyrics-summary" ? contextSummary : "",
      musicalKey: context.musicalKey,
      remix: context.remix,
      title: context.title,
    }),
  };
}

function activeManualSetlistTracks(
  manualSetlist: ManualSetlistStatus,
): TrackTimelineItem[] {
  const activeIndex = manualSetlist.activeIndex;

  if (
    typeof activeIndex !== "number" ||
    activeIndex < 0 ||
    activeIndex >= manualSetlist.tracks.length
  ) {
    return manualSetlist.tracks;
  }

  return manualSetlist.tracks.slice(activeIndex);
}

function trackToSongContext(
  track: TrackTimelineItem | null | undefined,
  position: number,
): TrackSongContext | null {
  if (!track?.title) {
    return null;
  }

  const artist = track.artists.join(", ");
  const genre = track.genre?.trim();
  const bpm = typeof track.bpm === "number" ? track.bpm : undefined;
  const lyricsSummary = cleanContextSummary(track.lyricsSummary);
  const contextSummary =
    lyricsSummary ||
    metadataContextSummary({
      artist,
      bpm,
      genre,
      musicalKey: track.musicalKey,
      remix: track.remix,
      title: track.title,
    });
  const contextSource = lyricsSummary
    ? (track.contextSource ?? "manual-summary")
    : "metadata";

  return {
    id: `context-${track.id}`,
    trackId: track.id,
    canonicalKey: track.canonicalKey,
    providerId: track.providerId,
    source: track.source,
    position,
    title: track.title,
    artist,
    album: track.album?.trim() || undefined,
    genre: genre || undefined,
    isrc: track.isrc,
    localFileFingerprint: track.localFileFingerprint,
    musicalKey: track.musicalKey?.trim() || undefined,
    providerTrackId: track.providerTrackId,
    remix: track.remix?.trim() || undefined,
    bpm,
    durationMs: track.durationMs,
    progressMs: track.progressMs,
    isPlaying: track.isPlaying,
    contextSource,
    contextSummary,
    lyricsSummary,
    searchTerm: contextSearchTermFromParts({
      artist,
      bpm,
      contextSummary,
      genre,
      musicalKey: track.musicalKey,
      remix: track.remix,
      title: track.title,
    }),
    summary: songContextSummaryText({
      artist,
      bpm,
      contextSource,
      contextSummary,
      genre,
      lyricsSummary,
      musicalKey: track.musicalKey,
      remix: track.remix,
      title: track.title,
    }),
  };
}

function songContextSummaryText({
  artist,
  bpm,
  contextSource,
  contextSummary,
  genre,
  lyricsSummary,
  musicalKey,
  remix,
  title,
}: {
  artist: string;
  bpm: number | undefined;
  contextSource: TrackSongContext["contextSource"];
  contextSummary: string;
  genre: string | undefined;
  lyricsSummary: string;
  musicalKey: string | undefined;
  remix: string | undefined;
  title: string;
}): string {
  const summaryLabel = contextSummaryLabel(contextSource);

  return [
    `Track: ${title}.`,
    artist ? `Artist: ${artist}.` : "",
    genre ? `Genre: ${genre}.` : "",
    remix ? `Version: ${remix}.` : "",
    musicalKey ? `Musical key: ${musicalKey}.` : "",
    bpm ? `Approximate tempo: ${bpm} BPM.` : "",
    contextSummary ? `${summaryLabel}: ${contextSummary}.` : "",
    "Use this as mood, color, rhythm, and scene direction only.",
    lyricsSummary
      ? "Do not quote lyrics, render lyric text, or show karaoke overlays."
      : "No lyrics text is available or stored.",
  ]
    .filter(Boolean)
    .join(" ");
}

function metadataContextSummary({
  artist,
  bpm,
  genre,
  musicalKey,
  remix,
  title,
}: {
  artist: string;
  bpm: number | undefined;
  genre: string | undefined;
  musicalKey: string | undefined;
  remix: string | undefined;
  title: string;
}): string {
  const descriptors = [
    genre,
    remix,
    musicalKey ? `${musicalKey} musical key` : "",
    energyDescriptor(bpm),
    titleVisualDescriptor(title),
    artist ? "artist and title metadata" : "title metadata",
  ].filter(Boolean);

  return cleanContextSummary(descriptors.join(", "));
}

function energyDescriptor(bpm: number | undefined): string {
  if (!bpm) {
    return "music-driven visual mood";
  }

  if (bpm >= 135) {
    return "high-tempo rave energy";
  }

  if (bpm >= 122) {
    return "steady dancefloor pulse";
  }

  return "slower warm-up groove";
}

function titleVisualDescriptor(title: string): string {
  const lowerTitle = title.toLowerCase();

  if (
    /\b(tunnel|subway|metro|underground|warehouse|industrial)\b/u.test(
      lowerTitle,
    )
  ) {
    return "industrial underground visual cues";
  }

  if (/\b(sun|sunrise|light|bright|release|euphoria)\b/u.test(lowerTitle)) {
    return "bright euphoric release cues";
  }

  if (/\b(yoga|breath|meditation|calm|zen|relax)\b/u.test(lowerTitle)) {
    return "calm breath-led visual cues";
  }

  if (/\b(ocean|water|forest|nature|mountain|river)\b/u.test(lowerTitle)) {
    return "natural movement visual cues";
  }

  if (/\b(rap|hip hop|hip-hop|trap|street|cypher)\b/u.test(lowerTitle)) {
    return "urban hip hop visual cues";
  }

  if (/\b(dark|night|shadow|black|void)\b/u.test(lowerTitle)) {
    return "dark night visual cues";
  }

  if (/\b(retro|disco|vintage|classic)\b/u.test(lowerTitle)) {
    return "retro dancefloor visual cues";
  }

  return "music video visual cues";
}

function contextSummaryLabel(
  source: TrackSongContext["contextSource"],
): string {
  if (source === "web-summary") {
    return "Web/metadata summary";
  }

  if (source === "metadata") {
    return "Metadata summary";
  }

  return "Song/Lyrics summary";
}

function uniqueTracks(
  tracks: Array<TrackTimelineItem | null | undefined>,
): TrackTimelineItem[] {
  const seen = new Set<string>();
  const unique: TrackTimelineItem[] = [];

  for (const track of tracks) {
    if (!track) {
      continue;
    }

    const key =
      track.canonicalKey ||
      track.uri ||
      `${track.title}:${track.artists.join(",")}:${track.remix ?? ""}`;
    const normalizedKey = key.toLowerCase();

    if (seen.has(normalizedKey)) {
      continue;
    }

    seen.add(normalizedKey);
    unique.push(track);
  }

  return unique;
}

function contextSearchTermFromParts({
  artist,
  bpm,
  contextSummary,
  genre,
  musicalKey,
  remix,
  title,
}: {
  artist: string;
  bpm: number | undefined;
  contextSummary: string;
  genre: string | undefined;
  musicalKey: string | undefined;
  remix: string | undefined;
  title: string;
}): string {
  return [
    title,
    artist,
    genre,
    remix,
    musicalKey,
    typeof bpm === "number" ? `${bpm} bpm` : "",
    contextSummary,
    "music mood live action footage",
  ]
    .filter(Boolean)
    .join(" ");
}

function cleanContextSummary(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, 520);
}
