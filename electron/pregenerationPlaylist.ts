import {
  reducePlayerState,
  type MediaClip,
  type PlayerState,
} from "./playerState";
import { queueEventSetClipsNext } from "./eventSetPlaylistOrder";

export function enqueuePregeneratedAssetClips({
  assetIds,
  loadClip,
  state,
}: {
  assetIds: string[] | undefined;
  loadClip: (assetId: string) => MediaClip | null;
  state: PlayerState;
}): { changed: boolean; state: PlayerState } {
  if (!assetIds?.length) {
    return { changed: false, state };
  }

  let changed = false;
  let nextState = state;

  for (const assetId of assetIds) {
    const clip = loadClip(assetId);

    if (!clip) {
      continue;
    }

    if (clip.providerId) {
      nextState = reducePlayerState(nextState, {
        type: "set-provider-enabled",
        providerId: clip.providerId,
        enabled: true,
      });
    }

    nextState = reducePlayerState(nextState, {
      type: "enqueue-clip",
      clip,
    });
    changed = true;
  }

  return { changed, state: nextState };
}

export function queueEventSetAssetPacks({
  currentAssetIds,
  loadClip,
  nextAssetIds,
  state,
}: {
  currentAssetIds: string[];
  loadClip: (assetId: string) => MediaClip | null;
  nextAssetIds: string[];
  state: PlayerState;
}): { changed: boolean; state: PlayerState } {
  const clips = loadUniqueClips(
    [...currentAssetIds, ...nextAssetIds],
    loadClip,
  );
  if (!clips.length) {
    return { changed: false, state };
  }

  let nextState = state;
  for (const providerId of new Set(
    clips.map((clip) => clip.providerId).filter(Boolean),
  )) {
    nextState = reducePlayerState(nextState, {
      type: "set-provider-enabled",
      providerId: providerId as string,
      enabled: true,
    });
  }
  nextState = queueEventSetClipsNext(nextState, clips);
  return { changed: true, state: nextState };
}

function loadUniqueClips(
  assetIds: string[],
  loadClip: (assetId: string) => MediaClip | null,
): MediaClip[] {
  const seenAssets = new Set<string>();
  const clips: MediaClip[] = [];

  for (const assetId of assetIds) {
    if (seenAssets.has(assetId)) continue;
    seenAssets.add(assetId);
    const clip = loadClip(assetId);
    if (clip) clips.push(clip);
  }

  return clips;
}
