export type LibraryClipNotificationRef = {
  id: string;
  title: string;
};

export type LibraryClipPlaylistRef = {
  id: string;
};

export function detectNewLibraryClips<TClip extends LibraryClipNotificationRef>(
  previousIds: Set<string> | null,
  clips: TClip[],
): { nextIds: Set<string>; newClips: TClip[] } {
  const nextIds = new Set(clips.map((clip) => clip.id));

  if (!previousIds) {
    return { nextIds, newClips: [] };
  }

  return {
    nextIds,
    newClips: clips.filter((clip) => !previousIds.has(clip.id)),
  };
}

export function libraryClipIdsMissingFromPlaylist<
  TClip extends LibraryClipPlaylistRef,
>(libraryClips: TClip[], playlistClips: LibraryClipPlaylistRef[]): string[] {
  const playlistIds = new Set(playlistClips.map((clip) => clip.id));

  return libraryClips
    .filter((clip) => !playlistIds.has(clip.id))
    .map((clip) => clip.id);
}
