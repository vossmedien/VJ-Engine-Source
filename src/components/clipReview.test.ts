import { describe, expect, it } from "vitest";
import { de } from "../i18n/de";
import type { MediaClip } from "../lib/player";
import {
  clipIsAutoExcludedFromPlaylist,
  clipReviewReasonLabels,
} from "./clipReview";

describe("clip review labels", () => {
  it("explains test-pattern clips and marks them as autoplay excluded", () => {
    const clip = fakeClip(["needs-review", "test-pattern"]);

    expect(clipReviewReasonLabels(clip, de)).toEqual([
      de.library.review.reasons.testPattern,
    ]);
    expect(clipIsAutoExcludedFromPlaylist(clip)).toBe(true);
  });

  it("falls back to a generic reason when only needs-review is known", () => {
    expect(clipReviewReasonLabels(fakeClip(["needs-review"]), de)).toEqual([
      de.library.review.reasons.needsReview,
    ]);
  });

  it("does not show review labels for party-ready clips", () => {
    expect(clipReviewReasonLabels(fakeClip(["party-ready"]), de)).toEqual([]);
    expect(clipIsAutoExcludedFromPlaylist(fakeClip(["party-ready"]))).toBe(
      false,
    );
  });

  it("marks known visualizer and strobe clips as excluded", () => {
    const clip = fakeClip(["needs-review", "visualizer-strobe"]);

    expect(clipReviewReasonLabels(clip, de)).toEqual([
      de.library.review.reasons.visualizerStrobe,
    ]);
    expect(clipIsAutoExcludedFromPlaylist(clip)).toBe(true);
  });

  it("marks slideshow montage clips as excluded", () => {
    const clip = fakeClip(["needs-review", "slideshow-montage"]);

    expect(clipReviewReasonLabels(clip, de)).toEqual([
      de.library.review.reasons.slideshowMontage,
    ]);
    expect(clipIsAutoExcludedFromPlaylist(clip)).toBe(true);
  });

  it("marks stock footage clips as excluded", () => {
    const clip = fakeClip(["needs-review", "stock-footage"]);

    expect(clipReviewReasonLabels(clip, de)).toEqual([
      de.library.review.reasons.stockFootage,
    ]);
    expect(clipIsAutoExcludedFromPlaylist(clip)).toBe(true);
  });

  it("marks off-theme scenic clips as excluded", () => {
    const clip = fakeClip(["needs-review", "off-theme"]);

    expect(clipReviewReasonLabels(clip, de)).toEqual([
      de.library.review.reasons.offTheme,
    ]);
    expect(clipIsAutoExcludedFromPlaylist(clip)).toBe(true);
  });
});

function fakeClip(tags: string[]): MediaClip {
  return {
    durationSeconds: 8,
    id: "clip",
    source: "provider",
    src: "/clip.mp4",
    tags,
    title: "Clip",
  };
}
