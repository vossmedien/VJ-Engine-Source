import crypto from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import { withDjTrackIdentity } from "./djTrackIdentity";
import type { DjSourceId, TrackTimelineItem } from "./trackSourceContracts";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseAttributeValue: true,
  trimValues: true,
});
const MAX_TRACK_PLAN_CHARACTERS = 24 * 1024 * 1024;

type XmlRecord = Record<string, unknown>;

export function parseTraktorNml(text: string): TrackTimelineItem[] {
  const parsed = safeParseXml(text);
  if (!parsed) return [];
  const root = asRecord(parsed).NML;
  const nml = asRecord(root);
  const collectionEntries = asArray(asRecord(nml.COLLECTION).ENTRY);
  const tracksByKey = new Map<string, TrackTimelineItem>();

  for (const value of collectionEntries) {
    const entry = asRecord(value);
    const location = asRecord(entry.LOCATION);
    const primaryKey = asRecord(entry.PRIMARYKEY);
    const key = stringValue(primaryKey["@_KEY"]) || locationKey(location);
    const track = xmlTrack(entry, "traktor", "plan", key);
    if (track && key) tracksByKey.set(key, track);
  }

  const playlists = collectTraktorPlaylists(asRecord(nml.PLAYLISTS).NODE);
  const selected =
    playlists.find((item) =>
      /preparation|prepare|vorbereitung/i.test(item.name),
    ) ?? playlists.find((item) => item.keys.length > 0);
  const planned = selected?.keys
    .map((key) => tracksByKey.get(key))
    .filter((track): track is TrackTimelineItem => Boolean(track));

  return (planned?.length ? planned : [...tracksByKey.values()]).slice(0, 250);
}

export function parseRekordboxXml(text: string): TrackTimelineItem[] {
  const parsed = safeParseXml(text);
  if (!parsed) return [];
  const document = asRecord(asRecord(parsed).DJ_PLAYLISTS);
  const collection = asArray(asRecord(document.COLLECTION).TRACK);
  const tracksByKey = new Map<string, TrackTimelineItem>();

  for (const value of collection) {
    const entry = asRecord(value);
    const key = stringValue(entry["@_TrackID"]);
    const track = xmlTrack(entry, "rekordbox", "plan", key);
    if (track && key) tracksByKey.set(key, track);
  }

  const keys = collectRekordboxPlaylistKeys(asRecord(document.PLAYLISTS).NODE);
  const planned = keys
    .map((key) => tracksByKey.get(key))
    .filter((track): track is TrackTimelineItem => Boolean(track));
  return (planned.length ? planned : [...tracksByKey.values()]).slice(0, 250);
}

export function parseM3uPlan(
  text: string,
  providerId: DjSourceId,
): TrackTimelineItem[] {
  const tracks: TrackTimelineItem[] = [];
  let pending: { artist: string; durationMs?: number; title: string } | null =
    null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("#EXTINF:")) {
      const match = line.match(/^#EXTINF:([\d.-]+),(.*)$/u);
      if (!match) continue;
      const titleText = match[2].trim();
      const split = titleText.split(/\s+[-–—]\s+/u);
      pending = {
        artist: split.length > 1 ? split.shift()!.trim() : "",
        durationMs:
          Number(match[1]) > 0
            ? Math.round(Number(match[1]) * 1_000)
            : undefined,
        title: (split.join(" - ") || titleText).trim(),
      };
      continue;
    }
    if (!line || line.startsWith("#")) continue;
    const fallback = trackPartsFromPath(line);
    const metadata: { artist: string; durationMs?: number; title: string } =
      pending ?? fallback;
    pending = null;
    if (!metadata.title) continue;
    tracks.push(
      withDjTrackIdentity({
        id: `${providerId}:${hash(`${line}:${metadata.title}`)}`,
        artists: metadata.artist ? [metadata.artist] : [],
        durationMs: metadata.durationMs,
        providerId,
        source: "plan",
        sourceText: line,
        title: metadata.title,
        uri: line,
      }),
    );
    if (tracks.length >= 250) break;
  }
  return tracks.slice(0, 250);
}

export function parsePlsPlan(
  text: string,
  providerId: DjSourceId,
): TrackTimelineItem[] {
  const entries = new Map<
    number,
    { durationMs?: number; file?: string; title?: string }
  >();

  for (const rawLine of text.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^(File|Title|Length)(\d+)=(.*)$/iu);
    if (!match) continue;
    const index = Number(match[2]);
    if (!Number.isInteger(index) || index < 1 || index > 250) continue;
    const entry = entries.get(index) ?? {};
    const value = match[3].trim();
    if (match[1].toLowerCase() === "file") entry.file = value;
    if (match[1].toLowerCase() === "title") entry.title = value;
    if (match[1].toLowerCase() === "length") {
      const durationSeconds = Number(value);
      if (Number.isFinite(durationSeconds) && durationSeconds > 0) {
        entry.durationMs = Math.round(durationSeconds * 1_000);
      }
    }
    entries.set(index, entry);
  }

  return [...entries.entries()]
    .sort(([left], [right]) => left - right)
    .flatMap(([index, entry]) => {
      const fallback = trackPartsFromPath(entry.file ?? "");
      const titleText = entry.title || fallback.title;
      const parts = titleText.split(/\s+[-–—]\s+/u);
      const artist = parts.length > 1 ? parts.shift()!.trim() : fallback.artist;
      const title = (parts.join(" - ") || titleText).trim();
      if (!title) return [];
      return [
        withDjTrackIdentity({
          id: `${providerId}:${hash(`${index}:${entry.file}:${titleText}`)}`,
          artists: artist ? [artist] : [],
          durationMs: entry.durationMs,
          providerId,
          source: "plan" as const,
          sourceText: entry.file,
          title,
          uri: entry.file,
        }),
      ];
    })
    .slice(0, 250);
}

export function parseDelimitedPlan(
  text: string,
  providerId: DjSourceId,
): TrackTimelineItem[] {
  const rows = parseDelimitedRows(text);
  if (!rows.length) return [];
  const header = rows[0].map(normalizedColumn);
  const hasHeader = header.some((value) =>
    ["title", "track", "artist"].includes(value),
  );
  const titleIndex = Math.max(
    0,
    header.findIndex((value) => value === "title" || value === "track"),
  );
  const artistIndex = header.findIndex((value) => value === "artist");
  const bpmIndex = header.findIndex((value) => value === "bpm");
  const albumIndex = columnIndex(header, "album");
  const durationIndex = columnIndex(
    header,
    "duration",
    "length",
    "playtime",
    "totaltime",
  );
  const genreIndex = columnIndex(header, "genre");
  const isrcIndex = columnIndex(header, "isrc");
  const keyIndex = columnIndex(header, "key", "musicalkey", "tonality");
  const locationIndex = columnIndex(
    header,
    "file",
    "filepath",
    "location",
    "path",
    "uri",
  );
  const providerTrackIdIndex = columnIndex(
    header,
    "id",
    "trackid",
    "tracknumber",
    "uuid",
  );
  const remixIndex = columnIndex(header, "mix", "remix", "remixer", "version");

  const tracks: TrackTimelineItem[] = [];
  rows.slice(hasHeader ? 1 : 0).forEach((columns, index) => {
    const title = columns[titleIndex] || "";
    if (!title) return;
    const artist = artistIndex >= 0 ? columns[artistIndex] || "" : "";
    const bpm = bpmIndex >= 0 ? Number(columns[bpmIndex]) : NaN;
    const providerTrackId = cell(columns, providerTrackIdIndex);
    tracks.push(
      withDjTrackIdentity({
        album: cell(columns, albumIndex) || undefined,
        id: providerTrackId
          ? `${providerId}:${providerTrackId}`
          : `${providerId}:${hash(`${index}:${title}:${artist}`)}`,
        artists: artist ? [artist] : [],
        bpm: Number.isFinite(bpm) && bpm > 0 ? bpm : undefined,
        durationMs: parseDurationMs(cell(columns, durationIndex)),
        genre: cell(columns, genreIndex) || undefined,
        isrc: cell(columns, isrcIndex) || undefined,
        musicalKey: cell(columns, keyIndex) || undefined,
        providerId,
        providerTrackId: providerTrackId || undefined,
        remix: cell(columns, remixIndex) || undefined,
        source: "plan" as const,
        sourceText: columns.join(" | "),
        title,
        uri: cell(columns, locationIndex) || undefined,
      }),
    );
  });
  return tracks.slice(0, 250);
}

function parseDelimitedRows(text: string): string[][] {
  const separator = detectDelimiter(text);
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let quoted = false;

  const pushField = () => {
    row.push(field.trim());
    field = "";
  };
  const pushRow = () => {
    pushField();
    if (row.some(Boolean)) rows.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    if (rows.length >= 251) break;
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (!quoted && character === separator) {
      pushField();
      continue;
    }
    if (!quoted && (character === "\n" || character === "\r")) {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      pushRow();
      continue;
    }
    field += character;
  }
  if (field || row.length) pushRow();
  return rows;
}

function detectDelimiter(text: string): "\t" | ";" | "," {
  const firstRecord = text.split(/\r?\n/, 1)[0] ?? "";
  const counts = (["\t", ";", ","] as const).map((separator) => ({
    separator,
    count: firstRecord.split(separator).length - 1,
  }));
  counts.sort((left, right) => right.count - left.count);
  return counts[0]?.count ? counts[0].separator : ",";
}

function xmlTrack(
  entry: XmlRecord,
  providerId: "traktor" | "rekordbox",
  source: "plan",
  key: string,
): TrackTimelineItem | null {
  const info = asRecord(entry.INFO);
  const location = asRecord(entry.LOCATION);
  const musicalKey = asRecord(entry.MUSICAL_KEY);
  const tempo = asRecord(entry.TEMPO);
  const title = stringValue(entry["@_TITLE"] ?? entry["@_Name"]);
  if (!title) return null;
  const artist = stringValue(entry["@_ARTIST"] ?? entry["@_Artist"]);
  const bpm = numberValue(tempo["@_BPM"] ?? entry["@_AverageBpm"]);
  const durationSeconds = numberValue(
    info["@_PLAYTIME"] ?? entry["@_TotalTime"],
  );
  return withDjTrackIdentity({
    id: `${providerId}:${key || hash(`${artist}:${title}`)}`,
    album: stringValue(entry["@_ALBUM"] ?? entry["@_Album"]) || undefined,
    artists: artist ? [artist] : [],
    bpm: bpm || undefined,
    durationMs: durationSeconds
      ? Math.round(durationSeconds * 1_000)
      : undefined,
    genre: stringValue(info["@_GENRE"] ?? entry["@_Genre"]) || undefined,
    isrc: stringValue(info["@_ISRC"] ?? entry["@_ISRC"]) || undefined,
    musicalKey:
      stringValue(musicalKey["@_VALUE"] ?? entry["@_Tonality"]) || undefined,
    providerId,
    providerTrackId: key || undefined,
    remix: stringValue(entry["@_REMIXER"] ?? entry["@_Remixer"]) || undefined,
    source,
    title,
    uri:
      stringValue(entry["@_Location"]) ||
      traktorLocationUri(location) ||
      undefined,
  });
}

function collectTraktorPlaylists(
  value: unknown,
): Array<{ name: string; keys: string[] }> {
  const output: Array<{ name: string; keys: string[] }> = [];
  const visit = (nodeValue: unknown) => {
    for (const candidate of asArray(nodeValue)) {
      const node = asRecord(candidate);
      const playlist = asRecord(node.PLAYLIST);
      const keys = asArray(playlist.ENTRY)
        .map((entry) =>
          stringValue(asRecord(asRecord(entry).PRIMARYKEY)["@_KEY"]),
        )
        .filter(Boolean);
      if (keys.length) output.push({ name: stringValue(node["@_NAME"]), keys });
      visit(asRecord(node.SUBNODES).NODE);
    }
  };
  visit(value);
  return output;
}

function collectRekordboxPlaylistKeys(value: unknown): string[] {
  const playlists: Array<{ name: string; keys: string[] }> = [];
  const visit = (nodeValue: unknown) => {
    for (const candidate of asArray(nodeValue)) {
      const node = asRecord(candidate);
      const keys = asArray(node.TRACK)
        .map((track) =>
          stringValue(asRecord(track)["@_Key"] ?? asRecord(track)["@_TrackID"]),
        )
        .filter(Boolean);
      if (keys.length)
        playlists.push({ name: stringValue(node["@_Name"]), keys });
      visit(node.NODE);
    }
  };
  visit(value);
  return (
    (
      playlists.find((item) =>
        /preparation|prepare|vorbereitung/i.test(item.name),
      ) ?? playlists.find((item) => item.keys.length > 0)
    )?.keys ?? []
  );
}

function locationKey(location: XmlRecord): string {
  return [location["@_VOLUME"], location["@_DIR"], location["@_FILE"]]
    .map(stringValue)
    .filter(Boolean)
    .join(":");
}

function trackPartsFromPath(value: string) {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    // A malformed percent escape should not invalidate the remaining plan.
  }
  decoded = decoded.split(/[\\/]/u).pop() ?? value;
  const clean = decoded.replace(/\.[a-z0-9]{2,5}$/iu, "");
  const parts = clean.split(/\s+[-–—]\s+/u);
  return {
    artist: parts.length > 1 ? parts.shift()!.trim() : "",
    durationMs: undefined,
    title: (parts.join(" - ") || clean).trim(),
  };
}

function asRecord(value: unknown): XmlRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as XmlRecord)
    : {};
}

function safeParseXml(text: string): unknown | null {
  if (text.length > MAX_TRACK_PLAN_CHARACTERS) return null;
  try {
    return xmlParser.parse(text);
  } catch {
    return null;
  }
}

function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return value === undefined || value === null ? [] : [value];
}

function stringValue(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";
}

function numberValue(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function normalizedColumn(value: string): string {
  return value.toLowerCase().replace(/[^a-z]/g, "");
}

function columnIndex(header: string[], ...aliases: string[]): number {
  return header.findIndex((value) => aliases.includes(value));
}

function cell(columns: string[], index: number): string {
  return index >= 0 ? columns[index]?.trim() || "" : "";
}

function parseDurationMs(value: string): number | undefined {
  if (!value) return undefined;
  if (/^\d+(?:\.\d+)?$/u.test(value)) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
    return Math.round(numeric > 10_000 ? numeric : numeric * 1_000);
  }
  const parts = value.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part) || part < 0))
    return undefined;
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  return seconds > 0 ? Math.round(seconds * 1_000) : undefined;
}

function traktorLocationUri(location: XmlRecord): string {
  const directory = stringValue(location["@_DIR"])
    .replace(/^\/:/u, "/")
    .replaceAll("/:", "/");
  const file = stringValue(location["@_FILE"]);
  return directory && file ? `${directory}${file}` : "";
}

function hash(value: string): string {
  return crypto.createHash("sha1").update(value).digest("hex").slice(0, 16);
}
