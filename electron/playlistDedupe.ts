export type PlaylistDedupeClip = {
  assetId?: string;
  id: string;
  providerId?: string;
  segmentEndSeconds?: number;
  segmentId?: string;
  segmentStartSeconds?: number;
  source?: string;
  title: string;
};

type DedupeIndex<T extends PlaylistDedupeClip> = {
  assetIds: Map<string, T[]>;
  clipIds: Map<string, T>;
  fingerprints: Map<string, T[]>;
};

type PlaylistDedupeOptions = {
  maxClipsPerAsset?: number;
};

const MAX_PLAYLIST_CLIPS_PER_ASSET = 1;

export function appendUniquePlaylistClips<T extends PlaylistDedupeClip>(
  currentPlaylist: T[],
  candidates: T[],
  limit = Number.POSITIVE_INFINITY,
  options: PlaylistDedupeOptions = {},
): T[] {
  const index = createDedupeIndex(currentPlaylist);
  const appended: T[] = [];
  const maxItems = Math.max(0, Math.floor(limit));

  for (const candidate of candidates) {
    if (appended.length >= maxItems) {
      break;
    }

    if (duplicateFromIndex(index, candidate, options)) {
      continue;
    }

    addToIndex(index, candidate);
    appended.push(candidate);
  }

  return appended;
}

export function findDuplicatePlaylistClip<T extends PlaylistDedupeClip>(
  playlist: T[],
  candidate: PlaylistDedupeClip,
): T | null {
  return duplicateFromIndex(createDedupeIndex(playlist), candidate);
}

export function uniquePlaylistClips<T extends PlaylistDedupeClip>(
  playlist: T[],
  options: PlaylistDedupeOptions = {},
): T[] {
  const index = createDedupeIndex<T>([]);
  const uniqueClips: T[] = [];

  for (const clip of playlist) {
    if (duplicateFromIndex(index, clip, options)) {
      continue;
    }

    addToIndex(index, clip);
    uniqueClips.push(clip);
  }

  return uniqueClips;
}

function createDedupeIndex<T extends PlaylistDedupeClip>(
  clips: T[],
): DedupeIndex<T> {
  const index: DedupeIndex<T> = {
    assetIds: new Map(),
    clipIds: new Map(),
    fingerprints: new Map(),
  };

  for (const clip of clips) {
    addToIndex(index, clip);
  }

  return index;
}

function duplicateFromIndex<T extends PlaylistDedupeClip>(
  index: DedupeIndex<T>,
  candidate: PlaylistDedupeClip,
  options: PlaylistDedupeOptions = {},
): T | null {
  return (
    index.clipIds.get(candidate.id) ??
    duplicateByAsset(index, candidate, options) ??
    duplicateByFingerprint(index, candidate) ??
    null
  );
}

function duplicateByAsset<T extends PlaylistDedupeClip>(
  index: DedupeIndex<T>,
  candidate: PlaylistDedupeClip,
  options: PlaylistDedupeOptions,
): T | undefined {
  if (!candidate.assetId) {
    return undefined;
  }

  const existingClips = index.assetIds.get(candidate.assetId) ?? [];

  if (!existingClips.length) {
    return undefined;
  }

  if (canAppendSegmentVariant(candidate, existingClips, options)) {
    return undefined;
  }

  return existingClips[0];
}

function duplicateByFingerprint<T extends PlaylistDedupeClip>(
  index: DedupeIndex<T>,
  candidate: PlaylistDedupeClip,
): T | undefined {
  const fingerprint = playlistClipFingerprint(candidate);

  if (!fingerprint) {
    return undefined;
  }

  return (index.fingerprints.get(fingerprint) ?? []).find(
    (clip) => !sameAssetSegmentVariant(candidate, clip),
  );
}

function addToIndex<T extends PlaylistDedupeClip>(
  index: DedupeIndex<T>,
  clip: T,
): void {
  index.clipIds.set(clip.id, clip);

  if (clip.assetId) {
    index.assetIds.set(clip.assetId, [
      ...(index.assetIds.get(clip.assetId) ?? []),
      clip,
    ]);
  }

  const fingerprint = playlistClipFingerprint(clip);

  if (fingerprint) {
    index.fingerprints.set(fingerprint, [
      ...(index.fingerprints.get(fingerprint) ?? []),
      clip,
    ]);
  }
}

function playlistClipFingerprint(clip: PlaylistDedupeClip): string | null {
  const title = normalizedTitle(clip.title);

  if (title.length < 12) {
    return null;
  }

  const provider = normalizedToken(clip.providerId ?? clip.source ?? "clip");
  return `${provider}:${title}`;
}

function canAppendSegmentVariant<T extends PlaylistDedupeClip>(
  candidate: PlaylistDedupeClip,
  existingClips: T[],
  options: PlaylistDedupeOptions,
): boolean {
  if (!candidate.segmentId || !candidate.assetId) {
    return false;
  }

  if (existingClips.some((clip) => !clip.segmentId)) {
    return false;
  }

  if (existingClips.length >= normalizedMaxClipsPerAsset(options)) {
    return false;
  }

  return !existingClips.some((clip) => segmentsOverlap(candidate, clip));
}

function normalizedMaxClipsPerAsset(options: PlaylistDedupeOptions): number {
  const value = Number(options.maxClipsPerAsset);

  return Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : MAX_PLAYLIST_CLIPS_PER_ASSET;
}

function sameAssetSegmentVariant(
  candidate: PlaylistDedupeClip,
  existing: PlaylistDedupeClip,
): boolean {
  return Boolean(
    candidate.assetId &&
    existing.assetId === candidate.assetId &&
    candidate.segmentId &&
    existing.segmentId,
  );
}

function segmentsOverlap(
  candidate: PlaylistDedupeClip,
  existing: PlaylistDedupeClip,
): boolean {
  const candidateStart = segmentSecond(candidate.segmentStartSeconds);
  const candidateEnd = segmentSecond(candidate.segmentEndSeconds);
  const existingStart = segmentSecond(existing.segmentStartSeconds);
  const existingEnd = segmentSecond(existing.segmentEndSeconds);

  if (
    candidateStart === null ||
    candidateEnd === null ||
    existingStart === null ||
    existingEnd === null
  ) {
    return candidate.segmentId === existing.segmentId;
  }

  return candidateStart < existingEnd && existingStart < candidateEnd;
}

function segmentSecond(value: number | undefined): number | null {
  const second = Number(value);

  return Number.isFinite(second) ? second : null;
}

function normalizedTitle(title: string): string {
  const withoutSegment = title.replace(
    /\s*·\s*\d{1,2}:\d{2}(?::\d{2})?-\d{1,2}:\d{2}(?::\d{2})?$/u,
    "",
  );

  return normalizedToken(
    withoutSegment
      .replace(/[\s.]+style\s*:\s*.*$/iu, "")
      .replace(/[\s.]+lighting\s*:\s*.*$/iu, "")
      .replace(/^\s*ai\s+/iu, ""),
  );
}

function normalizedToken(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
}
