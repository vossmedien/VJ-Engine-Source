import type { Messages } from "../i18n";
import type { MediaClip } from "../lib/player";

type ReviewReasonKey = keyof Messages["library"]["review"]["reasons"];

const reviewReasonTags: Array<{ key: ReviewReasonKey; tag: string }> = [
  { key: "testPattern", tag: "test-pattern" },
  { key: "offTheme", tag: "off-theme" },
  { key: "tooDark", tag: "too-dark" },
  { key: "static", tag: "static" },
  { key: "slideshowMontage", tag: "slideshow-montage" },
  { key: "stockFootage", tag: "stock-footage" },
  { key: "textHeavy", tag: "text-heavy-risk" },
  { key: "visualizerStrobe", tag: "visualizer-strobe" },
  { key: "watermark", tag: "watermark-risk" },
];

export function clipReviewReasonLabels(
  clip: MediaClip,
  messages: Messages,
): string[] {
  const tags = clipTagSet(clip);
  const labels = reviewReasonTags
    .filter((item) => tags.has(item.tag))
    .map((item) => messages.library.review.reasons[item.key]);

  if (labels.length === 0 && tags.has("needs-review")) {
    labels.push(messages.library.review.reasons.needsReview);
  }

  return labels;
}

export function clipIsAutoExcludedFromPlaylist(clip: MediaClip): boolean {
  const tags = clipTagSet(clip);

  return (
    tags.has("test-pattern") ||
    tags.has("off-theme") ||
    tags.has("slideshow-montage") ||
    tags.has("stock-footage") ||
    tags.has("stock-video") ||
    tags.has("visualizer-strobe")
  );
}

function clipTagSet(clip: MediaClip): Set<string> {
  return new Set((clip.tags ?? []).map((tag) => tag.toLowerCase()));
}
