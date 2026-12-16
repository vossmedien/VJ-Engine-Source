import { selectContextClip } from "./playerContextMatch";
import type { MediaClip } from "./playerState";
import type {
  TrackSongContext,
  TrackVisualPlanEntry,
  TrackVisualPlanStatus,
} from "./trackSourceContracts";

const RECENT_WINDOW = 24;
const MAX_CANDIDATES = 3;

export function buildTrackVisualPlan({
  clips,
  contexts,
  recentAssetIds = [],
  recentClipIds = [],
  now = Date.now,
}: {
  clips: MediaClip[];
  contexts: TrackSongContext[];
  recentAssetIds?: string[];
  recentClipIds?: string[];
  now?: () => number;
}): TrackVisualPlanStatus {
  const recentAssets = new Set(recentAssetIds.slice(0, RECENT_WINDOW));
  const recentClips = new Set(recentClipIds.slice(0, RECENT_WINDOW));
  const plannedAssets: string[] = [];
  const plannedClips: string[] = [];
  const entries = contexts.map((context) => {
    const entry = planEntry(context, clips, {
      excludedAssetIds: [
        ...recentAssets,
        ...plannedAssets.slice(-RECENT_WINDOW),
      ],
      excludedClipIds: [...recentClips, ...plannedClips.slice(-RECENT_WINDOW)],
    });
    if (entry.selectedAssetId) plannedAssets.push(entry.selectedAssetId);
    if (entry.selectedClipId) plannedClips.push(entry.selectedClipId);
    return entry;
  });
  const warmEntry =
    entries.find((entry) => entry.horizon === "next" && entry.selectedClipId) ??
    entries.find((entry) => entry.horizon === "later" && entry.selectedClipId);
  const readyTracks = entries.filter(
    (entry) => entry.status !== "missing",
  ).length;

  return {
    entries,
    generatedAt: new Date(now()).toISOString(),
    missingTracks: entries.length - readyTracks,
    readyTracks,
    recentWindow: RECENT_WINDOW,
    totalTracks: entries.length,
    ...(warmEntry?.selectedAssetId
      ? { warmAssetId: warmEntry.selectedAssetId }
      : {}),
    ...(warmEntry?.selectedClipId
      ? { warmClipId: warmEntry.selectedClipId }
      : {}),
    ...(warmEntry ? { warmTrackId: warmEntry.trackId } : {}),
  };
}

function planEntry(
  context: TrackSongContext,
  clips: MediaClip[],
  exclusions: { excludedAssetIds: string[]; excludedClipIds: string[] },
): TrackVisualPlanEntry {
  const buckets = candidateBuckets(context, clips);
  const selected = selectCandidate(buckets, exclusions);
  const allCandidates = uniqueClips([
    ...buckets.manual,
    ...buckets.automatic,
    ...buckets.semantic,
    ...buckets.fallback,
  ]).slice(0, MAX_CANDIDATES);
  const reason = selected
    ? candidateReason(selected, buckets)
    : ("missing" as const);

  return {
    candidateClipIds: allCandidates.map((clip) => clip.id),
    contextId: context.id,
    horizon: visualHorizon(context),
    reason,
    ...(selected?.assetId ? { selectedAssetId: selected.assetId } : {}),
    ...(selected ? { selectedClipId: selected.id } : {}),
    status: !selected
      ? "missing"
      : reason === "quality-fallback"
        ? "fallback"
        : "ready",
    trackId: context.trackId,
  };
}

function candidateBuckets(context: TrackSongContext, clips: MediaClip[]) {
  const manual = clips
    .filter((clip) => matchingLinks(clip, context, "manual"))
    .sort(compareQuality);
  const automatic = clips
    .filter(
      (clip) =>
        !manual.includes(clip) &&
        (matchingLinks(clip, context, "automatic") ||
          clip.trackIds?.some((id) => trackKeys(context).has(id))),
    )
    .sort(compareQuality);
  const linked = new Set([...manual, ...automatic].map((clip) => clip.id));
  const semantic: MediaClip[] = [];
  const semanticPool = clips.filter((clip) => !linked.has(clip.id));
  const semanticExcluded = new Set<string>();
  for (let index = 0; index < MAX_CANDIDATES; index += 1) {
    const match = selectContextClip(semanticPool, null, context, {
      excludedClipIds: semanticExcluded,
    });
    if (!match) break;
    semantic.push(match);
    semanticExcluded.add(match.id);
  }
  const fallbackCandidates = clips
    .filter((clip) => !linked.has(clip.id) && !semantic.includes(clip))
    .sort(compareQuality);
  const unlinkedFallback = fallbackCandidates.filter(
    (clip) => !clip.trackIds?.length && !clip.trackLinks?.length,
  );
  const fallback = unlinkedFallback.length
    ? unlinkedFallback
    : fallbackCandidates;
  return { automatic, fallback, manual, semantic };
}

function selectCandidate(
  buckets: ReturnType<typeof candidateBuckets>,
  exclusions: { excludedAssetIds: string[]; excludedClipIds: string[] },
): MediaClip | null {
  const assetIds = new Set(exclusions.excludedAssetIds);
  const clipIds = new Set(exclusions.excludedClipIds);
  for (const bucket of [
    buckets.manual,
    buckets.automatic,
    buckets.semantic,
    buckets.fallback,
  ]) {
    if (!bucket.length) continue;
    const candidate = bucket.find(
      (clip) =>
        !clipIds.has(clip.id) && !(clip.assetId && assetIds.has(clip.assetId)),
    );
    return candidate ?? bucket[0];
  }
  return null;
}

function candidateReason(
  clip: MediaClip,
  buckets: ReturnType<typeof candidateBuckets>,
): TrackVisualPlanEntry["reason"] {
  if (buckets.manual.includes(clip)) return "manual-link";
  if (buckets.automatic.includes(clip)) return "automatic-link";
  if (buckets.semantic.includes(clip)) return "semantic";
  return "quality-fallback";
}

function matchingLinks(
  clip: MediaClip,
  context: TrackSongContext,
  kind: "manual" | "automatic",
): boolean {
  const keys = trackKeys(context);
  return Boolean(
    clip.trackLinks?.some(
      (link) =>
        (kind === "manual" ? link.manual : link.automatic) &&
        (keys.has(link.canonicalTrackId) ||
          link.trackIds.some((trackId) => keys.has(trackId))),
    ),
  );
}

function trackKeys(context: TrackSongContext): Set<string> {
  return new Set(
    [
      context.trackId,
      context.id,
      context.canonicalKey,
      context.isrc,
      context.isrc ? `isrc:${context.isrc}` : undefined,
      context.providerTrackId,
      context.providerTrackId
        ? `provider:${context.providerId}:${context.providerTrackId}`
        : undefined,
      context.localFileFingerprint,
      context.localFileFingerprint
        ? `file:${context.localFileFingerprint}`
        : undefined,
    ].filter((value): value is string => Boolean(value)),
  );
}

function visualHorizon(
  context: TrackSongContext,
): TrackVisualPlanEntry["horizon"] {
  if (
    context.position === 0 &&
    ["current", "history", "recognized"].includes(context.source)
  ) {
    return "now";
  }
  return context.source === "loaded-deck" ? "next" : "later";
}

function compareQuality(left: MediaClip, right: MediaClip): number {
  return (right.qualityScore ?? 0) - (left.qualityScore ?? 0);
}

function uniqueClips(clips: MediaClip[]): MediaClip[] {
  const seen = new Set<string>();
  return clips.filter((clip) => {
    if (seen.has(clip.id)) return false;
    seen.add(clip.id);
    return true;
  });
}
