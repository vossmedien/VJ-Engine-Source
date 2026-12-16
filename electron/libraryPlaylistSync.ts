import {
  reducePlayerState,
  type MediaClip,
  type PlayerState,
} from "./playerState";
import { selectContextClip } from "./playerContextMatch";
import {
  appendUniquePlaylistClips,
  uniquePlaylistClips,
} from "./playlistDedupe";
import {
  playlistCoverageTargetReached,
  playlistPlaybackCoverageSeconds,
} from "./playlistCoverage";

const DEFAULT_PLAYLIST_MIN_NETWORK_DURATION_SECONDS = 10;
const FILL_TARGET_MIN_NETWORK_MOTION = 0.02;
const LONG_SET_LIBRARY_LOAD_LIMIT = 500;

export function appendNewLibraryClips({
  currentPlaylist,
  knownClipIds,
  libraryClips,
  trackContext,
}: {
  currentPlaylist: MediaClip[];
  knownClipIds: Set<string>;
  libraryClips: MediaClip[];
  trackContext?: PlayerState["controls"]["trackContext"];
}): { appendedClipIds: string[]; playlist: MediaClip[] } {
  const playlist = uniquePlaylistClips(currentPlaylist);
  const candidates = libraryClips.filter((clip) => !knownClipIds.has(clip.id));
  const appendedClips = appendUniquePlaylistClips(
    playlist,
    orderLibraryClipsForContext(candidates, playlist, trackContext ?? null),
  );

  return {
    appendedClipIds: appendedClips.map((clip) => clip.id),
    playlist: [...playlist, ...appendedClips],
  };
}

export function fillPlaylistFromLibrary({
  currentPlaylist,
  libraryClips,
  maxSegmentsPerAsset,
  targetCount,
  targetDurationSeconds,
  trackContext,
  maxClipLoops,
}: {
  currentPlaylist: MediaClip[];
  libraryClips: MediaClip[];
  maxClipLoops?: number;
  maxSegmentsPerAsset?: number;
  targetCount: number;
  targetDurationSeconds?: number;
  trackContext?: PlayerState["controls"]["trackContext"];
}): { appendedClipIds: string[]; playlist: MediaClip[] } {
  const target = Math.max(0, Math.floor(targetCount));
  const playlist = uniquePlaylistClips(currentPlaylist, {
    maxClipsPerAsset: maxSegmentsPerAsset,
  });
  const durationTarget = normalizedTargetDuration(targetDurationSeconds);

  if (setCoverageReached(playlist, target, durationTarget, maxClipLoops)) {
    return { appendedClipIds: [], playlist };
  }

  const appendedClips = selectPlaylistFillClips(
    playlist,
    orderLibraryClipsForContext(libraryClips, playlist, trackContext ?? null),
    target,
    durationTarget,
    maxClipLoops,
    maxSegmentsPerAsset,
  );

  return {
    appendedClipIds: appendedClips.map((clip) => clip.id),
    playlist: [...playlist, ...appendedClips],
  };
}

export function appendContextLibraryClips({
  currentPlaylist,
  libraryClips,
  maxClips,
  trackContext,
}: {
  currentPlaylist: MediaClip[];
  libraryClips: MediaClip[];
  maxClips: number;
  trackContext?: PlayerState["controls"]["trackContext"];
}): { appendedClipIds: string[]; playlist: MediaClip[] } {
  const playlist = uniquePlaylistClips(currentPlaylist);
  const limit = Math.max(0, Math.floor(maxClips));

  if (!limit || !trackContext) {
    return { appendedClipIds: [], playlist };
  }

  const appendedClips = appendUniquePlaylistClips(
    playlist,
    orderLibraryClipsForContext(libraryClips, playlist, trackContext, {
      includeRemainder: false,
    }),
    limit,
  );

  return {
    appendedClipIds: appendedClips.map((clip) => clip.id),
    playlist: [...playlist, ...appendedClips],
  };
}

export function clipIdSet(clips: MediaClip[]): Set<string> {
  return new Set(clips.map((clip) => clip.id));
}

export function libraryLoadLimitForTarget(
  targetCount: number | undefined,
): number | undefined {
  const candidate = Number(targetCount);

  if (!Number.isFinite(candidate) || candidate <= 64) {
    return undefined;
  }

  return Math.min(200, Math.floor(candidate));
}

export function libraryLoadLimitForSync(
  mode: LibraryPlaylistSyncMode | undefined,
  targetCount: number | undefined,
  targetDurationSeconds?: number,
): number | undefined {
  return mode === "append-new" || mode === "append-context"
    ? 200
    : normalizedTargetDuration(targetDurationSeconds) > 0
      ? LONG_SET_LIBRARY_LOAD_LIMIT
      : libraryLoadLimitForTarget(targetCount);
}

export function libraryMinNetworkDurationForSync(
  mode: LibraryPlaylistSyncMode | undefined,
  minDurationSeconds?: number,
): number | undefined {
  const duration = Number(minDurationSeconds);

  return mode === "fill-target" && Number.isFinite(duration) && duration > 0
    ? Math.max(5, Math.floor(duration))
    : DEFAULT_PLAYLIST_MIN_NETWORK_DURATION_SECONDS;
}

export function libraryMinNetworkMotionForSync(
  mode: LibraryPlaylistSyncMode | undefined,
): number | undefined {
  return mode === "fill-target" ? FILL_TARGET_MIN_NETWORK_MOTION : undefined;
}

export function libraryMaxSegmentsPerAssetForSync(
  mode: LibraryPlaylistSyncMode | undefined,
  targetDurationSeconds?: number,
): number | undefined {
  const duration = normalizedTargetDuration(targetDurationSeconds);

  if (mode !== "fill-target" || duration < 30 * 60) {
    return undefined;
  }

  return 1;
}

export function libraryLoadOptionsForActiveSet({
  activeSetTargetDurationSeconds,
  minDurationSeconds,
  mode,
  targetCount,
  targetDurationSeconds,
}: {
  activeSetTargetDurationSeconds?: number;
  minDurationSeconds?: number;
  mode?: LibraryPlaylistSyncMode;
  targetCount?: number;
  targetDurationSeconds?: number;
}): {
  limit?: number;
  maxSegmentsPerAsset?: number;
  minNetworkDurationSeconds?: number;
  minNetworkMotion?: number;
} {
  const effectiveTargetDurationSeconds =
    targetDurationSeconds ?? activeSetTargetDurationSeconds;
  const effectiveMode =
    mode === "fill-target" || effectiveTargetDurationSeconds
      ? "fill-target"
      : mode;

  return {
    limit: libraryLoadLimitForSync(
      effectiveMode,
      targetCount,
      effectiveTargetDurationSeconds,
    ),
    maxSegmentsPerAsset: libraryMaxSegmentsPerAssetForSync(
      effectiveMode,
      effectiveTargetDurationSeconds,
    ),
    minNetworkDurationSeconds: libraryMinNetworkDurationForSync(
      effectiveMode,
      minDurationSeconds,
    ),
    minNetworkMotion: libraryMinNetworkMotionForSync(effectiveMode),
  };
}

export type LibraryPlaylistSyncMode =
  "append-context" | "append-new" | "fill-target" | "replace";

export function syncLibraryPlaylist({
  knownClipIds,
  libraryClips,
  libraryStatus,
  mode,
  state,
  targetCount,
  targetDurationSeconds,
}: {
  knownClipIds: Set<string>;
  libraryClips: MediaClip[];
  libraryStatus: PlayerState["controls"]["libraryStatus"];
  mode: LibraryPlaylistSyncMode;
  state: PlayerState;
  targetCount?: number;
  targetDurationSeconds?: number;
}): { knownClipIds: Set<string>; state: PlayerState } {
  const hasLibrary = libraryClips.length > 0;
  const nextStatus = {
    ...libraryStatus,
    activeSource: "library",
  } as const;
  const maxSegmentsPerAsset = libraryMaxSegmentsPerAssetForSync(
    mode,
    targetDurationSeconds,
  );
  const dedupedLibraryClips = uniquePlaylistClips(libraryClips, {
    maxClipsPerAsset: maxSegmentsPerAsset,
  });
  const shouldReplace =
    mode === "replace" ||
    !hasLibrary ||
    state.controls.libraryStatus.activeSource !== "library";
  const shouldPreserveCurrentOrder =
    mode === "replace" &&
    hasLibrary &&
    state.controls.libraryStatus.activeSource === "library" &&
    state.playlist.some((clip) => clip.source !== "diagnostic");
  const replacementLibraryClips = hasLibrary
    ? shouldPreserveCurrentOrder
      ? preservePlaylistOrderForLibraryRefresh({
          currentPlaylist: state.playlist,
          libraryClips: dedupedLibraryClips,
          trackContext: state.controls.trackContext ?? null,
        })
      : orderLibraryClipsForContext(
          dedupedLibraryClips,
          [],
          state.controls.trackContext ?? null,
        )
    : [];
  const playlist = shouldReplace
    ? hasLibrary
      ? replacementLibraryClips.slice(
          0,
          targetClipCount(targetCount, replacementLibraryClips.length),
        )
      : []
    : mode === "append-context"
      ? appendContextLibraryClips({
          currentPlaylist: state.playlist,
          libraryClips: dedupedLibraryClips,
          maxClips: targetClipCount(targetCount, 3),
          trackContext: state.controls.trackContext,
        }).playlist
      : mode === "fill-target"
        ? fillPlaylistFromLibrary({
            currentPlaylist: state.playlist,
            libraryClips: dedupedLibraryClips,
            maxClipLoops: state.visual.settings.maxClipLoops,
            maxSegmentsPerAsset,
            targetCount: targetClipCount(targetCount, state.playlist.length),
            targetDurationSeconds,
            trackContext: state.controls.trackContext,
          }).playlist
        : appendNewLibraryClips({
            currentPlaylist: state.playlist,
            knownClipIds,
            libraryClips: dedupedLibraryClips,
            trackContext: state.controls.trackContext,
          }).playlist;

  return {
    knownClipIds: knownLibraryClipIds(playlist, libraryClips),
    state: reducePlayerState(state, {
      type: "replace-playlist",
      playlist,
      libraryStatus: nextStatus,
    }),
  };
}

function preservePlaylistOrderForLibraryRefresh({
  currentPlaylist,
  libraryClips,
  trackContext,
}: {
  currentPlaylist: MediaClip[];
  libraryClips: MediaClip[];
  trackContext: PlayerState["controls"]["trackContext"];
}): MediaClip[] {
  const libraryById = new Map(libraryClips.map((clip) => [clip.id, clip]));
  const retained = currentPlaylist
    .map((clip) => libraryById.get(clip.id))
    .filter((clip): clip is MediaClip => Boolean(clip));
  const retainedClipIds = new Set(retained.map((clip) => clip.id));
  const retainedAssetIds = new Set(
    retained
      .map((clip) => clip.assetId)
      .filter((assetId): assetId is string => Boolean(assetId)),
  );
  const newClips = libraryClips.filter(
    (clip) =>
      !retainedClipIds.has(clip.id) &&
      !(clip.assetId && retainedAssetIds.has(clip.assetId)),
  );

  return [
    ...retained,
    ...orderLibraryClipsForContext(newClips, retained, trackContext),
  ];
}

function orderLibraryClipsForContext(
  libraryClips: MediaClip[],
  currentPlaylist: MediaClip[],
  trackContext: PlayerState["controls"]["trackContext"],
  options: { includeRemainder?: boolean } = {},
): MediaClip[] {
  if (!trackContext) {
    return options.includeRemainder === false ? [] : libraryClips;
  }

  const ordered: MediaClip[] = [];
  const selectedClipIds = new Set<string>();
  const excludedClipIds = new Set(currentPlaylist.map((clip) => clip.id));
  const excludedAssetIds = new Set(
    currentPlaylist
      .map((clip) => clip.assetId)
      .filter((assetId): assetId is string => Boolean(assetId)),
  );

  while (true) {
    const selected = selectContextClip(libraryClips, null, trackContext, {
      excludedAssetIds,
      excludedClipIds,
    });

    if (!selected) {
      break;
    }

    selectedClipIds.add(selected.id);
    excludedClipIds.add(selected.id);
    if (selected.assetId) {
      excludedAssetIds.add(selected.assetId);
    }
    ordered.push(selected);
  }

  return options.includeRemainder === false
    ? ordered
    : [
        ...ordered,
        ...libraryClips.filter((clip) => !selectedClipIds.has(clip.id)),
      ];
}

function knownLibraryClipIds(
  playlist: MediaClip[],
  libraryClips: MediaClip[],
): Set<string> {
  const libraryClipIds = clipIdSet(libraryClips);

  return new Set(
    playlist.map((clip) => clip.id).filter((id) => libraryClipIds.has(id)),
  );
}

function targetClipCount(
  targetCount: number | undefined,
  fallback: number,
): number {
  const candidate = Number(targetCount);

  if (!Number.isFinite(candidate) || candidate <= 0) {
    return fallback;
  }

  return Math.floor(candidate);
}

function selectPlaylistFillClips(
  playlist: MediaClip[],
  candidates: MediaClip[],
  targetCount: number,
  targetDurationSeconds: number,
  maxClipLoops: number | undefined,
  maxSegmentsPerAsset: number | undefined,
): MediaClip[] {
  const appended: MediaClip[] = [];
  let nextPlaylist = playlist;

  for (const clip of appendUniquePlaylistClips(
    playlist,
    candidates,
    Number.POSITIVE_INFINITY,
    { maxClipsPerAsset: maxSegmentsPerAsset },
  )) {
    if (
      setCoverageReached(
        nextPlaylist,
        targetCount,
        targetDurationSeconds,
        maxClipLoops,
      )
    ) {
      break;
    }

    appended.push(clip);
    nextPlaylist = [...nextPlaylist, clip];
  }

  return appended;
}

function setCoverageReached(
  playlist: MediaClip[],
  targetCount: number,
  targetDurationSeconds: number,
  maxClipLoops: number | undefined,
): boolean {
  return playlistCoverageTargetReached({
    playlistCount: playlist.length,
    playlistDurationSeconds: playlistPlaybackCoverageSeconds(playlist, {
      maxClipLoops,
    }),
    targetCount,
    targetDurationSeconds,
  });
}

function normalizedTargetDuration(
  targetDurationSeconds: number | undefined,
): number {
  const duration = Number(targetDurationSeconds);

  return Number.isFinite(duration) && duration > 0 ? duration : 0;
}
