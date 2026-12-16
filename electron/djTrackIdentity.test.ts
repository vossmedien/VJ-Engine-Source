import { describe, expect, it } from "vitest";
import {
  canonicalDjTrackKey,
  localTrackFingerprint,
  sameDjTrackIdentity,
  splitTitleRemix,
  withDjTrackIdentity,
} from "./djTrackIdentity";
import type { TrackTimelineItem } from "./trackSourceContracts";

describe("DJ track identity", () => {
  it("prefers ISRC over provider, file and metadata identities", () => {
    const identified = withDjTrackIdentity({
      ...track("Warehouse (Extended Mix)"),
      isrc: "DE-ABC-26-12345",
      providerTrackId: "deck-track-7",
      uri: "/Music/Warehouse.mp3",
    });

    expect(identified).toMatchObject({
      canonicalKey: "isrc:DEABC2612345",
      isrc: "DEABC2612345",
      remix: "Extended Mix",
      title: "Warehouse",
    });
  });

  it("uses a provider identity before a local file fingerprint", () => {
    const identified = withDjTrackIdentity({
      ...track("Warehouse"),
      providerTrackId: "track:42",
      uri: "/Music/Warehouse.mp3",
    });
    expect(canonicalDjTrackKey(identified)).toBe("provider:virtualdj:track:42");
    expect(identified.localFileFingerprint).toMatch(/^[a-f0-9]{32}$/u);
  });

  it("never exposes a local path in its fingerprint", () => {
    const fingerprint = localTrackFingerprint(
      "file:///Users/test/Music/Secret%20Set.mp3",
      300_000,
    );
    expect(fingerprint).toMatch(/^[a-f0-9]{32}$/u);
    expect(fingerprint).not.toContain("Secret");
  });

  it("matches metadata durations within tolerance and separates remixes", () => {
    expect(
      sameDjTrackIdentity(
        { ...track("Release (Club Mix)"), durationMs: 301_000 },
        { ...track("Release"), durationMs: 303_500, remix: "Club Mix" },
      ),
    ).toBe(true);
    expect(
      sameDjTrackIdentity(
        { ...track("Release (Club Mix)"), durationMs: 301_000 },
        { ...track("Release (Radio Edit)"), durationMs: 301_000 },
      ),
    ).toBe(false);
    expect(
      sameDjTrackIdentity(
        { ...track("Release"), durationMs: 301_000 },
        { ...track("Release"), durationMs: 306_000 },
      ),
    ).toBe(false);
  });

  it("extracts common remix and version suffixes", () => {
    expect(splitTitleRemix("Pulse [Warehouse Rework]")).toEqual({
      remix: "Warehouse Rework",
      title: "Pulse",
    });
    expect(splitTitleRemix("Unchanged Title")).toEqual({
      title: "Unchanged Title",
    });
  });
});

function track(title: string): TrackTimelineItem {
  return {
    artists: ["DJ Example"],
    id: `virtualdj:${title}`,
    providerId: "virtualdj",
    source: "plan",
    title,
  };
}
