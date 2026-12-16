import { describe, expect, it } from "vitest";
import type { MediaClip } from "./player";
import { reconcileMediaClips } from "./mediaClipReconciliation";

describe("media clip reconciliation", () => {
  it("keeps the current array and objects for an unchanged IPC refresh", () => {
    const current = [clip("a"), clip("b")];
    const next = current.map((item) => ({
      ...item,
      tags: [...(item.tags ?? [])],
      trackIds: [...(item.trackIds ?? [])],
    }));

    const result = reconcileMediaClips(current, next);

    expect(result).toBe(current);
    expect(result[0]).toBe(current[0]);
    expect(result[1]).toBe(current[1]);
  });

  it("preserves existing objects when a new batch appends clips", () => {
    const current = [clip("a"), clip("b")];
    const appended = clip("c");
    const result = reconcileMediaClips(current, [
      { ...current[0] },
      { ...current[1] },
      appended,
    ]);

    expect(result).not.toBe(current);
    expect(result[0]).toBe(current[0]);
    expect(result[1]).toBe(current[1]);
    expect(result[2]).toBe(appended);
  });

  it("replaces a clip when a rendered media field changes", () => {
    const current = [clip("a")];
    const changed = {
      ...current[0],
      thumbnailSrc: "/media/a/thumbnail?v=2",
    };
    const result = reconcileMediaClips(current, [changed]);

    expect(result).not.toBe(current);
    expect(result[0]).toBe(changed);
  });
});

function clip(id: string): MediaClip {
  return {
    assetId: `asset-${id}`,
    durationSeconds: 30,
    id,
    posterSrc: `/media/${id}/poster`,
    providerId: "pexels",
    source: "provider",
    src: `/media/${id}/proxy`,
    tags: ["party"],
    thumbnailSrc: `/media/${id}/thumbnail`,
    title: `Clip ${id}`,
    trackIds: [`track-${id}`],
  };
}
