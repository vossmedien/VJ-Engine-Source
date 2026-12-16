import type { MediaClip } from "../lib/player";
import {
  findDuplicatePlaylistClip,
  uniquePlaylistClips,
} from "../lib/playlistDedupe";

export type LibraryFolderId =
  "all" | "youtube" | "ai" | "stock" | "uploads" | "review";

export type SortId =
  "newest" | "oldest" | "titleAsc" | "titleDesc" | "quality" | "duration";

export const virtualFolderIds: LibraryFolderId[] = [
  "all",
  "youtube",
  "ai",
  "stock",
  "uploads",
  "review",
];

export const sortIds: SortId[] = [
  "newest",
  "oldest",
  "titleAsc",
  "titleDesc",
  "quality",
  "duration",
];

export function buildLibraryFolders(
  clips: MediaClip[],
  customFolders: LibraryFolder[],
): Record<string, MediaClip[]> {
  const playable = clips.filter((clip) => clip.source !== "diagnostic");
  const folders: Record<string, MediaClip[]> = {
    all: playable,
    youtube: playable.filter((clip) => clip.providerId === "youtube"),
    ai: playable.filter((clip) => clip.providerId === "ai-google"),
    stock: playable.filter((clip) =>
      ["pexels", "pixabay"].includes(clip.providerId ?? ""),
    ),
    uploads: playable.filter((clip) => {
      const sourceId = clip.providerId ?? clip.source;

      return ["uploads", "upload", "local-folder", "local"].includes(sourceId);
    }),
    review: playable.filter((clip) => {
      return clipHasLibraryReviewFlag(clip);
    }),
  };

  for (const folder of customFolders) {
    folders[folder.id] = playable.filter((clip) => clip.folderId === folder.id);
  }

  return folders;
}

export function clipHasLibraryReviewFlag(clip: MediaClip): boolean {
  const tags = new Set((clip.tags ?? []).map((tag) => tag.toLowerCase()));

  if (tags.has("user-accepted")) {
    return false;
  }

  return libraryReviewTags.some((tag) => tags.has(tag));
}

const libraryReviewTags = [
  "needs-review",
  "off-theme",
  "slideshow-montage",
  "static",
  "stock-footage",
  "stock-video",
  "test-pattern",
  "text-heavy-risk",
  "too-dark",
  "visualizer-strobe",
  "watermark-risk",
];

export function sortClips(clips: MediaClip[], sortId: SortId): MediaClip[] {
  return [...clips].sort((left, right) => {
    if (sortId === "oldest") {
      return dateMs(left.createdAt) - dateMs(right.createdAt);
    }

    if (sortId === "titleAsc" || sortId === "titleDesc") {
      const result = left.title.localeCompare(right.title);
      return sortId === "titleAsc" ? result : -result;
    }

    if (sortId === "quality") {
      return (right.qualityScore ?? 0) - (left.qualityScore ?? 0);
    }

    if (sortId === "duration") {
      return right.durationSeconds - left.durationSeconds;
    }

    return dateMs(right.createdAt) - dateMs(left.createdAt);
  });
}

export function queueableBatchClips(
  clips: MediaClip[],
  playlist: MediaClip[],
): MediaClip[] {
  const queueable: MediaClip[] = [];

  for (const clip of uniquePlaylistClips(clips)) {
    if (!findDuplicatePlaylistClip([...playlist, ...queueable], clip)) {
      queueable.push(clip);
    }
  }

  return queueable;
}

function dateMs(value: string | undefined): number {
  const timestamp = value ? Date.parse(value) : 0;

  return Number.isFinite(timestamp) ? timestamp : 0;
}
