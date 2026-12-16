import type { MediaClip, PlayerState } from "./playerTypes";
import { selectContextClip } from "./playerContext";
import type { SchedulerTrackContext } from "./playerTypes";

export type ShuffleSelectionOptions = {
  activeClipId: string | null;
  context: SchedulerTrackContext | null;
  excludedAssetIds: Set<string>;
  excludedClipIds: Set<string>;
};

export type LeastRecentSelectionOptions = {
  excludedAssetIds: Set<string>;
  excludedClipIds: Set<string>;
  recentAssetIds: string[];
  recentClipIds: string[];
};

export function layerClipIds(state: PlayerState): Set<string> {
  return new Set(
    Object.values(state.layers)
      .map((layer) => layer.clipId)
      .filter((clipId): clipId is string => Boolean(clipId)),
  );
}

export function assetIdsForClips(
  clips: MediaClip[],
  clipIds: Set<string>,
): Set<string> {
  return new Set(
    clips
      .filter((clip) => clipIds.has(clip.id))
      .map((clip) => clip.assetId)
      .filter((assetId): assetId is string => Boolean(assetId)),
  );
}

export function wrapIndex(index: number, length: number): number {
  return ((index % length) + length) % length;
}

export function adjacentUnexcludedClip(
  clips: MediaClip[],
  fallbackClip: MediaClip,
  direction: 1 | -1,
  excludedClipIds: Set<string>,
  excludedAssetIds: Set<string>,
): MediaClip | null {
  const startIndex = clips.findIndex((clip) => clip.id === fallbackClip.id);

  for (let offset = 0; offset < clips.length; offset += 1) {
    const clip =
      clips[wrapIndex(startIndex + offset * direction, clips.length)];

    if (
      !excludedClipIds.has(clip.id) &&
      !(clip.assetId && excludedAssetIds.has(clip.assetId))
    ) {
      return clip;
    }
  }

  return null;
}

export function selectShuffleClip(
  clips: MediaClip[],
  options: ShuffleSelectionOptions,
  random = Math.random,
): MediaClip | null {
  const candidates = clips.filter(
    (clip) =>
      !isExcludedClip(clip, options.excludedClipIds, options.excludedAssetIds),
  );
  const contextClip = selectContextClip(
    candidates,
    options.activeClipId,
    options.context,
    {
      excludedAssetIds: options.excludedAssetIds,
      excludedClipIds: options.excludedClipIds,
    },
  );

  if (contextClip && random() < 0.25) {
    return contextClip;
  }

  return randomClip(candidates, random) ?? contextClip;
}

export function selectLeastRecentClip(
  clips: MediaClip[],
  options: LeastRecentSelectionOptions,
): MediaClip | null {
  const clipRanks = recentRankMap(options.recentClipIds);
  const assetRanks = recentRankMap(options.recentAssetIds);
  let selected: { clip: MediaClip; rank: number } | null = null;

  for (const clip of clips) {
    if (
      isExcludedClip(clip, options.excludedClipIds, options.excludedAssetIds)
    ) {
      continue;
    }

    const rank = clipRecencyRank(clip, clipRanks, assetRanks);

    if (!selected || rank > selected.rank) {
      selected = { clip, rank };
    }
  }

  return selected?.clip ?? null;
}

function randomClip<TClip>(clips: TClip[], random: () => number): TClip | null {
  if (!clips.length) {
    return null;
  }

  return clips[Math.min(clips.length - 1, Math.floor(random() * clips.length))];
}

function isExcludedClip(
  clip: MediaClip,
  excludedClipIds: Set<string>,
  excludedAssetIds: Set<string>,
): boolean {
  return (
    excludedClipIds.has(clip.id) ||
    Boolean(clip.assetId && excludedAssetIds.has(clip.assetId))
  );
}

function recentRankMap(values: string[]): Map<string, number> {
  return new Map(values.map((value, index) => [value, index]));
}

function clipRecencyRank(
  clip: MediaClip,
  clipRanks: Map<string, number>,
  assetRanks: Map<string, number>,
): number {
  const ranks = [
    clipRanks.get(clip.id),
    clip.assetId ? assetRanks.get(clip.assetId) : undefined,
  ].filter((rank): rank is number => rank !== undefined);

  if (!ranks.length) {
    return Number.POSITIVE_INFINITY;
  }

  return Math.min(...ranks);
}
