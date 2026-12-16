import path from "node:path";
import { parseM3uPlan } from "./djTrackPlanParsers";
import type { TrackTimelineItem } from "./trackSourceContracts";

const MAX_CRATE_BYTES = 24 * 1024 * 1024;
const MAX_RECORDS = 20_000;
const MAX_TRACKS = 250;

type TaggedRecord = {
  payloadEnd: number;
  payloadStart: number;
  tag: string;
};

export function parseSeratoCrate(
  buffer: Buffer,
  cratePath?: string,
): TrackTimelineItem[] {
  if (buffer.length > MAX_CRATE_BYTES)
    throw new Error("serato_crate_too_large");

  const root = seratoDriveRoot(cratePath);
  const paths: string[] = [];
  for (const record of taggedRecords(buffer, 0, buffer.length)) {
    if (record.tag !== "otrk") continue;
    const nested = taggedRecords(
      buffer,
      record.payloadStart,
      record.payloadEnd,
    );
    const pathRecord = nested.find((candidate) => candidate.tag === "ptrk");
    if (!pathRecord) continue;
    const value = decodeUtf16Be(
      buffer.subarray(pathRecord.payloadStart, pathRecord.payloadEnd),
    );
    if (!value) continue;
    paths.push(resolveSeratoTrackPath(value, root));
    if (paths.length >= MAX_TRACKS) break;
  }

  return paths.flatMap((trackPath) =>
    parseM3uPlan(trackPath, "serato").slice(0, 1),
  );
}

export function seratoDriveRoot(cratePath: string | undefined): string {
  if (!cratePath) return path.parse(process.cwd()).root;
  const resolved = path.resolve(cratePath);
  const parts = resolved.split(path.sep);
  const marker = parts.findIndex((part) => part.toLowerCase() === "_serato_");
  if (marker < 0) return path.parse(resolved).root;
  if (parts[1] === "Volumes" && parts[2]) {
    return path.join(path.sep, "Volumes", parts[2]);
  }
  return path.parse(resolved).root;
}

function taggedRecords(
  buffer: Buffer,
  start: number,
  end: number,
): TaggedRecord[] {
  const records: TaggedRecord[] = [];
  let offset = start;
  while (offset + 8 <= end && records.length < MAX_RECORDS) {
    const tag = buffer.toString("ascii", offset, offset + 4);
    const length = buffer.readUInt32BE(offset + 4);
    const payloadStart = offset + 8;
    const payloadEnd = payloadStart + length;
    if (!/^[a-z0-9]{4}$/u.test(tag) || payloadEnd > end) {
      throw new Error("serato_crate_invalid_record");
    }
    records.push({ payloadEnd, payloadStart, tag });
    offset = payloadEnd;
  }
  if (offset !== end) throw new Error("serato_crate_invalid_record");
  return records;
}

function decodeUtf16Be(buffer: Buffer): string {
  const evenLength = buffer.length - (buffer.length % 2);
  const swapped = Buffer.allocUnsafe(evenLength);
  for (let index = 0; index < evenLength; index += 2) {
    swapped[index] = buffer[index + 1];
    swapped[index + 1] = buffer[index];
  }
  return swapped.toString("utf16le").replace(/\0+$/gu, "").trim();
}

function resolveSeratoTrackPath(value: string, root: string): string {
  const normalized = value.replaceAll("\\", path.sep);
  return path.isAbsolute(normalized)
    ? path.normalize(normalized)
    : path.resolve(root, normalized);
}
