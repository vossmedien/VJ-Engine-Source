import type { MediaClip } from "../lib/player";
import { clipIsAutoExcludedFromPlaylist } from "./clipReview";

export function nextQueueClip(
  clips: MediaClip[],
  activeClipId: string | null,
): MediaClip | null {
  if (!clips.length) {
    return null;
  }

  if (!activeClipId) {
    return clips[0] ?? null;
  }

  const activeIndex = clips.findIndex((clip) => clip.id === activeClipId);

  if (activeIndex < 0) {
    return clips[0] ?? null;
  }

  if (clips.length <= 1) {
    return null;
  }

  return clips[(activeIndex + 1) % clips.length] ?? null;
}

const remoteReviewTags = new Set([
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
]);

export function clipHasRemoteReviewFlag(clip: MediaClip): boolean {
  return (
    clipIsAutoExcludedFromPlaylist(clip) ||
    (clip.tags ?? []).some((tag) => remoteReviewTags.has(tag.toLowerCase()))
  );
}
