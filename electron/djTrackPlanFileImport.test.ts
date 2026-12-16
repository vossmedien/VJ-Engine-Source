import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDjTrackPlanFile } from "./djTrackPlanFileImport";

let root = "";

describe("readDjTrackPlanFile", () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "vj-track-plan-"));
  });

  afterEach(() => {
    fs.rmSync(root, { force: true, recursive: true });
  });

  it("loads a generic M3U plan without requiring DJ software", () => {
    const filePath = path.join(root, "night.m3u8");
    fs.writeFileSync(
      filePath,
      [
        "#EXTM3U",
        "#EXTINF:210,DJ One - First Track",
        "/Music/DJ One - First Track.mp3",
      ].join("\n"),
    );

    const plan = readDjTrackPlanFile(filePath);

    expect(plan).toMatchObject({
      fileName: "night.m3u8",
      format: "m3u",
      sourceLabel: "night.m3u8",
    });
    expect(plan.tracks[0]).toMatchObject({
      artists: ["DJ One"],
      durationMs: 210_000,
      providerId: "file-import",
      title: "First Track",
    });
  });

  it("loads plain text through the manual setlist grammar", () => {
    const filePath = path.join(root, "plan.txt");
    fs.writeFileSync(filePath, "DJ One - First Track (128 BPM)\n");

    const plan = readDjTrackPlanFile(filePath);

    expect(plan.format).toBe("text");
    expect(plan.tracks[0]).toMatchObject({
      artists: ["DJ One"],
      bpm: 128,
      providerId: "manual-setlist",
      title: "First Track",
    });
  });

  it("loads a binary Serato crate as an ordered plan", () => {
    const filePath = path.join(root, "Night.crate");
    fs.writeFileSync(
      filePath,
      record(
        "otrk",
        record("ptrk", utf16be("Users/test/Music/DJ One - Crate Track.mp3")),
      ),
    );

    const plan = readDjTrackPlanFile(filePath);

    expect(plan).toMatchObject({
      fileName: "Night.crate",
      format: "serato-crate",
    });
    expect(plan.tracks[0]).toMatchObject({
      artists: ["DJ One"],
      providerId: "serato",
      title: "Crate Track",
    });
  });

  it("rejects unrelated XML instead of silently importing nothing", () => {
    const filePath = path.join(root, "unknown.xml");
    fs.writeFileSync(filePath, '<?xml version="1.0"?><library />');

    expect(() => readDjTrackPlanFile(filePath)).toThrow(
      "track_plan_xml_unsupported",
    );
  });
});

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
