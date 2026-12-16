export function summarizePlaylistTrackLinks(playerState) {
  const playlist = Array.isArray(playerState?.playlist)
    ? playerState.playlist
    : [];
  const currentTrackIds = currentPlayerTrackIds(playerState);
  const selectedClipId =
    typeof playerState?.selectedClipId === "string"
      ? playerState.selectedClipId
      : null;
  let linkedClipCount = 0;
  let currentTrackLinked = false;
  let selectedTrackLinked = false;

  for (const clip of playlist) {
    const ids = clipTrackIds(clip);
    if (!ids.length) {
      continue;
    }

    linkedClipCount += 1;
    if (ids.some((id) => currentTrackIds.has(id))) {
      currentTrackLinked = true;
      if (clip.id === selectedClipId) {
        selectedTrackLinked = true;
      }
    }
  }

  return {
    currentTrackIds: [...currentTrackIds],
    currentTrackLinked,
    linkedClipCount,
    playlistCount: playlist.length,
    selectedClipId,
    selectedTrackLinked,
  };
}

export function summarizePlaylistDuplicates(playerState) {
  const playlist = Array.isArray(playerState?.playlist)
    ? playerState.playlist
    : [];
  const ids = countDuplicates(playlist.map((clip) => stringValue(clip?.id)));
  const assetIds = countDuplicates(
    playlist.map((clip) => stringValue(clip?.assetId)),
  );
  const fingerprints = countDuplicates(playlist.map(playlistFingerprint));
  const duplicateCount =
    ids.duplicates.length +
    assetIds.duplicates.length +
    fingerprints.duplicates.length;

  return {
    duplicateAssetIds: assetIds.duplicates,
    duplicateClipIds: ids.duplicates,
    duplicateCount,
    duplicateFingerprints: fingerprints.duplicates,
    playlistCount: playlist.length,
  };
}

export function playlistHasCurrentTrackClip(playerState) {
  return summarizePlaylistTrackLinks(playerState).currentTrackLinked;
}

function currentPlayerTrackIds(playerState) {
  const context = playerState?.controls?.trackContext ?? {};
  return new Set(
    [context.trackId, context.id]
      .filter((value) => typeof value === "string")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

function clipTrackIds(clip) {
  const ids = Array.isArray(clip?.trackIds) ? clip.trackIds : [];
  return ids
    .filter((value) => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean);
}

function countDuplicates(values) {
  const counts = new Map();

  for (const value of values.filter(Boolean)) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }

  return {
    duplicates: [...counts.entries()]
      .filter(([, count]) => count > 1)
      .map(([value]) => value),
  };
}

function playlistFingerprint(clip) {
  const title = normalizedToken(
    stringValue(clip?.title)
      .replace(/\s*·\s*\d{1,2}:\d{2}(?::\d{2})?-\d{1,2}:\d{2}(?::\d{2})?$/u, "")
      .replace(/[\s.]+style\s*:\s*.*$/iu, "")
      .replace(/[\s.]+lighting\s*:\s*.*$/iu, "")
      .replace(/^\s*ai\s+/iu, ""),
  );

  if (title.length < 12) {
    return "";
  }

  return `${normalizedToken(stringValue(clip?.providerId ?? clip?.source))}:${title}`;
}

function normalizedToken(value) {
  return stringValue(value)
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
}

function stringValue(value) {
  return typeof value === "string" ? value.trim() : "";
}
