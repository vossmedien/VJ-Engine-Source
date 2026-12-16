import type { MediaClip } from "./player";

export function clipMatchesSearch(clip: MediaClip, query: string): boolean {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return true;
  }

  return [
    clip.title,
    clip.providerId,
    clip.source,
    clip.folderName,
    clip.contextText,
    ...(clip.tags ?? []),
    ...(clip.trackLabels ?? []),
  ]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(normalizedQuery));
}
