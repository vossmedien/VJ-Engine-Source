import { describe, expect, it } from "vitest";
import {
  detectNewLibraryClips,
  libraryClipIdsMissingFromPlaylist,
} from "./libraryClipNotifications";

describe("library clip notifications", () => {
  it("does not announce clips during the initial seed", () => {
    const result = detectNewLibraryClips(null, [
      { id: "clip-a", title: "Clip A" },
    ]);

    expect(result.newClips).toEqual([]);
    expect([...result.nextIds]).toEqual(["clip-a"]);
  });

  it("returns only clips that were not known before", () => {
    const result = detectNewLibraryClips(new Set(["clip-a"]), [
      { id: "clip-b", title: "Clip B" },
      { id: "clip-a", title: "Clip A" },
    ]);

    expect(result.newClips).toEqual([{ id: "clip-b", title: "Clip B" }]);
    expect([...result.nextIds]).toEqual(["clip-b", "clip-a"]);
  });

  it("finds new library clips that are not queued yet", () => {
    const missingIds = libraryClipIdsMissingFromPlaylist(
      [
        { id: "clip-a", title: "Clip A" },
        { id: "clip-b", title: "Clip B" },
      ],
      [{ id: "clip-a" }],
    );

    expect(missingIds).toEqual(["clip-b"]);
  });
});
