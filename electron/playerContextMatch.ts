export type ContextMatchClip = {
  assetId?: string;
  bpm?: number;
  contextText?: string;
  id: string;
  title: string;
  trackIds?: string[];
  providerId?: string;
  folderName?: string;
  qualityScore?: number;
  tags?: string[];
};

export type ContextSelectionOptions = {
  excludedAssetIds?: Iterable<string | null | undefined>;
  excludedClipIds?: Iterable<string | null | undefined>;
};

export type SchedulerContextLike = {
  id?: string;
  title: string;
  trackId?: string;
  providerId?: string;
  source?: string;
  artist?: string;
  bpm?: number;
  genre?: string;
  contextSummary?: string;
  lyricsSummary?: string;
  searchTerm?: string;
};

const GENERIC_CONTEXT_TERMS = new Set([
  "artist",
  "club",
  "crowd",
  "current",
  "dance",
  "driven",
  "live",
  "lyrics",
  "metadata",
  "mood",
  "video",
  "provider",
  "real",
  "song",
  "summary",
  "title",
  "track",
  "visual",
  "music",
  "footage",
]);

export function selectContextClip<TClip extends ContextMatchClip>(
  clips: TClip[],
  activeClipId: string | null,
  context: SchedulerContextLike | null,
  options: ContextSelectionOptions = {},
): TClip | null {
  if (!context) {
    return null;
  }

  const excludedClipIds = normalizedSet([
    activeClipId,
    ...(options.excludedClipIds ?? []),
  ]);
  const excludedAssetIds = normalizedSet(options.excludedAssetIds ?? []);
  const candidates = clips.filter(
    (clip) => !isExcludedClip(clip, excludedClipIds, excludedAssetIds),
  );
  const exactTrackMatches = candidates.filter((clip) =>
    isExplicitTrackMatch(clip, context),
  );
  const unlinkedCandidates = candidates.filter(
    (clip) => !hasOtherTrackLink(clip, context),
  );
  const allowsPlayableFallback =
    context.providerId === "spotify" && context.source === "current";
  const contextCandidates = exactTrackMatches.length
    ? exactTrackMatches
    : unlinkedCandidates.length
      ? unlinkedCandidates
      : allowsPlayableFallback
        ? candidates
        : [];
  const scored = contextCandidates
    .map((clip) => ({ clip, score: clipContextScore(clip, context) }))
    .filter((item) => item.score > 0)
    .sort(compareScoredClips);

  return (
    scored[0]?.clip ??
    (allowsPlayableFallback ? highestQualityClip(contextCandidates) : null)
  );
}

function highestQualityClip<TClip extends ContextMatchClip>(
  clips: TClip[],
): TClip | null {
  return (
    [...clips].sort(
      (left, right) => normalizedQuality(right) - normalizedQuality(left),
    )[0] ?? null
  );
}

function compareScoredClips<TClip extends ContextMatchClip>(
  left: { clip: TClip; score: number },
  right: { clip: TClip; score: number },
): number {
  return (
    right.score - left.score ||
    normalizedQuality(right.clip) - normalizedQuality(left.clip)
  );
}

function clipContextScore(
  clip: ContextMatchClip,
  context: SchedulerContextLike,
): number {
  const haystack = clipHaystack(clip);
  const tokens = tokenSet(haystack);
  const trackScore = explicitTrackScore(clip, context);
  const termScore = uniqueTerms(contextTerms(context)).reduce(
    (score, term) => score + (tokens.has(term) ? 2 : 0),
    0,
  );

  return (
    trackScore + termScore + bpmScore(clipBpm(clip, haystack), context.bpm)
  );
}

function explicitTrackScore(
  clip: ContextMatchClip,
  context: SchedulerContextLike,
): number {
  return isExplicitTrackMatch(clip, context) ? 100 : 0;
}

function isExplicitTrackMatch(
  clip: ContextMatchClip,
  context: SchedulerContextLike,
): boolean {
  const trackIds = new Set([context.trackId, context.id].filter(Boolean));

  if (!trackIds.size || !clip.trackIds?.length) {
    return false;
  }

  return clip.trackIds.some((trackId) => trackIds.has(trackId));
}

function hasOtherTrackLink(
  clip: ContextMatchClip,
  context: SchedulerContextLike,
): boolean {
  const trackIds = new Set([context.trackId, context.id].filter(Boolean));

  return Boolean(
    trackIds.size &&
    clip.trackIds?.length &&
    !clip.trackIds.some((trackId) => trackIds.has(trackId)),
  );
}

function clipHaystack(clip: ContextMatchClip): string {
  return [
    clip.title,
    clip.providerId,
    clip.folderName,
    clip.contextText,
    clip.bpm ? `${Math.round(clip.bpm)} bpm` : "",
    clip.tags?.join(" "),
  ]
    .join(" ")
    .toLowerCase();
}

function contextTerms(context: SchedulerContextLike): string[] {
  return [
    context.title,
    context.artist,
    context.bpm ? `${Math.round(context.bpm)} bpm` : "",
    context.genre,
    context.contextSummary,
    context.lyricsSummary,
    context.searchTerm,
  ]
    .join(" ")
    .toLowerCase()
    .split(/[^a-z0-9äöüß]+/i)
    .filter((term) => term.length >= 4 && !GENERIC_CONTEXT_TERMS.has(term));
}

function tokenSet(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .split(/[^a-z0-9äöüß]+/i)
      .filter(Boolean),
  );
}

function normalizedQuality(clip: ContextMatchClip): number {
  return typeof clip.qualityScore === "number" &&
    Number.isFinite(clip.qualityScore)
    ? clip.qualityScore
    : 0;
}

function isExcludedClip(
  clip: ContextMatchClip,
  excludedClipIds: Set<string>,
  excludedAssetIds: Set<string>,
): boolean {
  return (
    excludedClipIds.has(clip.id) ||
    Boolean(clip.assetId && excludedAssetIds.has(clip.assetId))
  );
}

function normalizedSet(
  values: Iterable<string | null | undefined>,
): Set<string> {
  return new Set(
    [...values].filter((value): value is string => Boolean(value)),
  );
}

function uniqueTerms(terms: string[]): string[] {
  return [...new Set(terms)];
}

function bpmScore(
  clipBpmValue: number | undefined,
  contextBpm: number | undefined,
): number {
  if (!clipBpmValue || !contextBpm) {
    return 0;
  }

  const delta = Math.abs(clipBpmValue - contextBpm);

  if (delta <= 2) {
    return 5;
  }

  if (delta <= 5) {
    return 3;
  }

  return delta <= 10 ? 1 : 0;
}

function clipBpm(clip: ContextMatchClip, haystack: string): number | undefined {
  if (typeof clip.bpm === "number" && Number.isFinite(clip.bpm)) {
    return clip.bpm;
  }

  const match = haystack.match(/\b(\d{2,3}(?:\.\d)?)\s*bpm\b/u);
  const bpm = Number(match?.[1]);

  if (Number.isFinite(bpm)) {
    return bpm;
  }

  return undefined;
}
