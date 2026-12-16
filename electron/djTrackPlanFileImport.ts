import fs from "node:fs";
import path from "node:path";
import {
  parseDelimitedPlan,
  parseM3uPlan,
  parsePlsPlan,
  parseRekordboxXml,
  parseTraktorNml,
} from "./djTrackPlanParsers";
import { parseSetlistText } from "./manualSetlistProvider";
import { parseSeratoCrate } from "./seratoCrateParser";
import type { DjSourceId, TrackTimelineItem } from "./trackSourceContracts";

const MAX_TRACK_PLAN_BYTES = 24 * 1024 * 1024;

export type DjTrackPlanFileFormat =
  "csv" | "m3u" | "nml" | "pls" | "rekordbox-xml" | "serato-crate" | "text";

export type DjTrackPlanFile = {
  fileName: string;
  format: DjTrackPlanFileFormat;
  sourceLabel: string;
  tracks: TrackTimelineItem[];
};

export function readDjTrackPlanFile(filePath: string): DjTrackPlanFile {
  const resolvedPath = path.resolve(filePath);
  const stat = fs.statSync(resolvedPath);
  if (!stat.isFile()) throw new Error("track_plan_file_required");
  if (stat.size > MAX_TRACK_PLAN_BYTES)
    throw new Error("track_plan_file_too_large");

  const fileName = path.basename(resolvedPath);
  const extension = path.extname(fileName).toLowerCase();
  const providerId = providerIdForFile(resolvedPath);
  const parsed =
    extension === ".crate"
      ? {
          format: "serato-crate" as const,
          tracks: parseSeratoCrate(fs.readFileSync(resolvedPath), resolvedPath),
        }
      : parseTrackPlanText(
          fs.readFileSync(resolvedPath, "utf8"),
          extension,
          providerId,
        );
  if (!parsed.tracks.length) throw new Error("track_plan_no_tracks");

  return {
    fileName,
    format: parsed.format,
    sourceLabel: fileName,
    tracks: parsed.tracks,
  };
}

function parseTrackPlanText(
  text: string,
  extension: string,
  providerId: DjSourceId,
): { format: DjTrackPlanFileFormat; tracks: TrackTimelineItem[] } {
  const trimmed = text.trimStart();
  if (extension === ".nml" || /^<\?xml[\s\S]*?<NML\b/iu.test(trimmed)) {
    return { format: "nml", tracks: parseTraktorNml(text) };
  }
  if (
    extension === ".xml" ||
    /^<\?xml/iu.test(trimmed) ||
    /^<DJ_PLAYLISTS\b/iu.test(trimmed)
  ) {
    if (!/<DJ_PLAYLISTS\b/iu.test(text))
      throw new Error("track_plan_xml_unsupported");
    return { format: "rekordbox-xml", tracks: parseRekordboxXml(text) };
  }
  if (extension === ".pls" || /^\[playlist\]/iu.test(trimmed)) {
    return { format: "pls", tracks: parsePlsPlan(text, providerId) };
  }
  if (
    extension === ".m3u" ||
    extension === ".m3u8" ||
    /^#EXTM3U/iu.test(trimmed)
  ) {
    return { format: "m3u", tracks: parseM3uPlan(text, providerId) };
  }
  if ([".csv", ".tsv"].includes(extension)) {
    return { format: "csv", tracks: parseDelimitedPlan(text, providerId) };
  }
  return { format: "text", tracks: parseSetlistText(text) };
}

function providerIdForFile(filePath: string): DjSourceId {
  const normalized = filePath.toLowerCase();
  if (normalized.includes("traktor") || normalized.endsWith(".nml"))
    return "traktor";
  if (normalized.includes("rekordbox")) return "rekordbox";
  if (normalized.includes("serato")) return "serato";
  if (
    normalized.includes("engine dj") ||
    normalized.includes("engine library")
  ) {
    return "engine-dj";
  }
  if (normalized.includes("virtualdj")) return "virtualdj";
  if (normalized.includes("mixxx")) return "mixxx";
  if (normalized.includes("djay")) return "djay";
  return "file-import";
}
