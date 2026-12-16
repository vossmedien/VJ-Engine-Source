import { describe, expect, it } from "vitest";
import type { LibraryTrackChoice } from "./libraryTrackLinkTypes";
import {
  resolveUploadTrackSelection,
  uploadSourceMetadata,
} from "./uploadController";

describe("optional upload track selection", () => {
  it("accepts an upload with no song selection", () => {
    const result = resolveUploadTrackSelection(
      new URL("http://localhost/files"),
      choices,
    );
    expect(result).toEqual({ ok: true, choices: [] });
  });

  it("accepts only choices snapshotted into the upload session", () => {
    const valid = resolveUploadTrackSelection(
      new URL("http://localhost/files?track=track%3Aone"),
      choices,
    );
    const invalid = resolveUploadTrackSelection(
      new URL("http://localhost/files?track=track%3Aunknown"),
      choices,
    );

    expect(valid.ok && valid.choices[0]?.canonicalTrackId).toBe("track:one");
    expect(invalid).toEqual({ ok: false, error: "unknown_track_choice" });
  });

  it("rejects more than twenty selected songs", () => {
    const url = new URL("http://localhost/files");
    for (let index = 0; index < 21; index += 1) {
      url.searchParams.append("track", `track:${index}`);
    }
    expect(resolveUploadTrackSelection(url, choices)).toEqual({
      ok: false,
      error: "too_many_track_links",
    });
  });
});

describe("upload source metadata", () => {
  it("preserves the user-facing filename as the library title", () => {
    expect(uploadSourceMetadata("iphone-party-upload.mp4", [])).toEqual({
      title: "iphone-party-upload",
      upload_original_name: "iphone-party-upload.mp4",
    });
  });

  it("keeps selected track links alongside the upload title", () => {
    expect(uploadSourceMetadata("party.mov", choices)).toMatchObject({
      title: "party",
      track_links: [
        {
          canonicalTrackId: "track:one",
          source: "manual",
          title: "One",
        },
      ],
    });
  });
});

const choices: LibraryTrackChoice[] = [
  {
    canonicalTrackId: "track:one",
    title: "One",
    artist: "Artist",
    label: "Artist - One",
    trackIds: ["track:one"],
    origins: ["catalog"],
    isCurrent: false,
  },
];
