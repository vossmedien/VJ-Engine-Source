import { describe, expect, it } from "vitest";
import { parseSeratoCrate, seratoDriveRoot } from "./seratoCrateParser";

describe("Serato crate parser", () => {
  it("reads ordered ptrk records without changing the crate", () => {
    const crate = Buffer.concat([
      record("vrsn", utf16be("1.0/Serato ScratchLive Crate")),
      trackRecord("Users/test/Music/DJ One - First Track.mp3"),
      trackRecord("Users/test/Music/DJ Two - Second Track.aiff"),
    ]);

    const tracks = parseSeratoCrate(
      crate,
      "/Users/test/Music/_Serato_/Subcrates/Night.crate",
    );

    expect(tracks.map((track) => track.title)).toEqual([
      "First Track",
      "Second Track",
    ]);
    expect(tracks[0]).toMatchObject({
      artists: ["DJ One"],
      localFileFingerprint: expect.stringMatching(/^[a-f0-9]{32}$/u),
      providerId: "serato",
      uri: "/Users/test/Music/DJ One - First Track.mp3",
    });
  });

  it("uses an external Serato folder's volume as relative path root", () => {
    expect(
      seratoDriveRoot("/Volumes/USB SET/_Serato_/Subcrates/Closing.crate"),
    ).toBe("/Volumes/USB SET");
  });

  it("rejects truncated and oversized records immediately", () => {
    const truncated = Buffer.alloc(12);
    truncated.write("otrk", 0, "ascii");
    truncated.writeUInt32BE(64, 4);

    expect(() => parseSeratoCrate(truncated)).toThrow(
      "serato_crate_invalid_record",
    );
  });
});

function trackRecord(trackPath: string): Buffer {
  return record("otrk", record("ptrk", utf16be(trackPath)));
}

function record(tag: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(tag, 0, "ascii");
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

function utf16be(value: string): Buffer {
  const littleEndian = Buffer.from(value, "utf16le");
  const bigEndian = Buffer.alloc(littleEndian.length);
  for (let index = 0; index < littleEndian.length; index += 2) {
    bigEndian[index] = littleEndian[index + 1];
    bigEndian[index + 1] = littleEndian[index];
  }
  return bigEndian;
}
