import fs from "node:fs";
import { withDjTrackIdentity } from "./djTrackIdentity";
import { createCachedProcessNameProbe } from "./processNameProbe";
import {
  expandHome,
  newestExistingPath,
  safeMtime,
} from "./sourceFileDiscovery";
import { DatabaseSync } from "./sqliteDatabase";
import type {
  PlaybackTrackSource,
  PlaybackTrackSourceStatus,
  TrackTimelineItem,
} from "./trackSourceContracts";

const DJAY_APPLICATION_PATHS = [
  "/Applications/djay Pro.app",
  "/Applications/djay.app",
];
const DJAY_DATABASE_PATHS = [
  "~/Music/djay/djay Media Library.djayMediaLibrary/MediaLibrary.db",
  "~/Music/djay/MediaLibrary.db",
  "~/Library/Containers/com.algoriddim.djay-pro-mac/Data/Library/Application Support/Algoriddim/MediaLibrary.db",
  "~/Library/Containers/com.algoriddim.djay-iphone-free/Data/Library/Application Support/djay Pro/MediaLibrary.db",
];
const CF_ABSOLUTE_TIME_EPOCH_MS = Date.UTC(2001, 0, 1);
const CURRENT_TRACK_GRACE_MS = 5 * 60 * 1_000;
const FALLBACK_TRACK_DURATION_MS = 15 * 60 * 1_000;
const MAX_STRING_SCAN_BYTES = 2_048;
const STRING_TAG = 0x08;
const isDjayProcessRunning = createCachedProcessNameProbe("djay Pro");

type DjayHistoryRecord = {
  artist: string;
  deckNumber?: number;
  durationMs?: number;
  isrc?: string;
  originSourceId?: string;
  providerTrackId: string;
  sessionUuid?: string;
  sourceUris: string[];
  startedAt?: Date;
  title: string;
  titleId?: string;
  uri?: string;
};

type DjayDatabaseSnapshot = {
  currentTrack: TrackTimelineItem | null;
  upcomingTracks: TrackTimelineItem[];
  updatedAt?: string;
};

export class DjaySource implements PlaybackTrackSource {
  readonly id = "djay";
  private active = false;
  private processCache?: { checkedAtMs: number; running: boolean };

  constructor(
    private readonly options: {
      applicationPaths?: string[];
      databasePaths?: string[];
      isRunning?: () => Promise<boolean>;
      now?: () => number;
      processCacheMs?: number;
    } = {},
  ) {}

  setActive(active: boolean): void {
    this.active = active;
  }

  async status(): Promise<PlaybackTrackSourceStatus> {
    const applicationPaths =
      this.options.applicationPaths ?? DJAY_APPLICATION_PATHS;
    const databasePaths = (
      this.options.databasePaths ?? DJAY_DATABASE_PATHS
    ).map(expandHome);
    const appAvailable = applicationPaths.some(fs.existsSync);
    const dataPath = newestExistingPath(databasePaths);
    const available = appAvailable || Boolean(dataPath);
    const running = available ? await this.processRunning() : false;

    let snapshot: DjayDatabaseSnapshot = {
      currentTrack: null,
      upcomingTracks: [],
    };
    let error: string | undefined;
    if (dataPath) {
      try {
        snapshot = readDjayDatabase(
          dataPath,
          this.now(),
          running && this.active,
        );
      } catch (cause) {
        error = publicError(cause, "djay_media_library_unreadable");
      }
    }

    const connected = running && this.active && Boolean(dataPath);
    return {
      id: this.id,
      name: "djay Pro",
      kind: "dj-software",
      available,
      connected,
      running,
      capabilities: {
        currentTrack: true,
        loadedDecks: false,
        upcomingTracks: true,
      },
      confidence:
        snapshot.currentTrack?.confidence ??
        (snapshot.upcomingTracks.length ? 0.72 : 0),
      currentTrack: snapshot.currentTrack,
      dataPath,
      error,
      health: error
        ? "error"
        : snapshot.currentTrack || snapshot.upcomingTracks.length
          ? "ready"
          : connected
            ? "idle"
            : available
              ? "needs-setup"
              : "offline",
      loadedTracks: [],
      setupHint:
        "djay lokal starten und einen Track abspielen; History und noch nicht gespielte Queue-Einträge werden read-only erkannt.",
      upcomingTracks: snapshot.upcomingTracks,
      updatedAt: snapshot.updatedAt ?? safeMtime(dataPath)?.toISOString(),
    };
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private async processRunning(): Promise<boolean> {
    const now = this.now();
    if (
      this.processCache &&
      now - this.processCache.checkedAtMs <
        (this.options.processCacheMs ?? 1_500)
    ) {
      return this.processCache.running;
    }
    const running = await (this.options.isRunning ?? isDjayProcessRunning)();
    this.processCache = { checkedAtMs: now, running };
    return running;
  }
}

export function readDjayDatabase(
  filePath: string,
  nowMs = Date.now(),
  exposeCurrentTrack = true,
): DjayDatabaseSnapshot {
  const database = new DatabaseSync(filePath, { readOnly: true });
  try {
    const row = database
      .prepare(
        `SELECT rowid, key, data
         FROM database2
         WHERE collection = 'historySessionItems'
         ORDER BY rowid DESC
         LIMIT 1`,
      )
      .get() as { rowid: number; key: string; data: Uint8Array } | undefined;
    if (!row) {
      return {
        currentTrack: null,
        upcomingTracks: readDjayQueue(database, []),
      };
    }

    const history = parseDjayHistoryRecord(Buffer.from(row.data), {
      lookupSourceUris: (titleId) => {
        const location = database
          .prepare(
            `SELECT data
             FROM database2
             WHERE collection IN (
               'localMediaItemLocations',
               'globalMediaItemLocations'
             ) AND key = ?
             LIMIT 1`,
          )
          .get(titleId) as { data: Uint8Array } | undefined;
        return location ? extractSourceUris(Buffer.from(location.data)) : [];
      },
      rowId: row.rowid,
      rowKey: row.key,
    });
    const updatedAt = history?.startedAt?.toISOString();
    const playedTitleIds = history?.sessionUuid
      ? readDjaySessionTitleIds(database, history.sessionUuid)
      : history?.titleId
        ? [history.titleId]
        : [];
    const upcomingTracks = readDjayQueue(database, playedTitleIds);
    return {
      currentTrack:
        history && exposeCurrentTrack && isLikelyCurrent(history, nowMs)
          ? toTimelineItem(history)
          : null,
      upcomingTracks,
      updatedAt,
    };
  } finally {
    database.close();
  }
}

export function parseDjayHistoryRecord(
  blob: Buffer,
  options: {
    lookupSourceUris?: (titleId: string) => string[];
    rowId?: number;
    rowKey?: string;
  } = {},
): DjayHistoryRecord | null {
  const title = extractString(blob, "title")?.trim() ?? "";
  const artist = extractString(blob, "artist")?.trim() ?? "";
  if (!title) return null;

  const titleId = extractTitleId(blob);
  const sourceUris = titleId ? (options.lookupSourceUris?.(titleId) ?? []) : [];
  const uuid = extractString(blob, "uuid")?.trim();
  const sessionUuid = extractString(blob, "sessionUUID")?.trim();
  const durationSeconds = extractDouble(blob, "duration");
  const deckNumber = extractDouble(blob, "deckNumber");
  const startedAt = extractDate(blob, "startTime");
  return {
    artist,
    deckNumber:
      deckNumber !== undefined && Number.isFinite(deckNumber)
        ? Math.max(0, Math.round(deckNumber))
        : undefined,
    durationMs:
      durationSeconds !== undefined && durationSeconds > 0
        ? Math.round(durationSeconds * 1_000)
        : undefined,
    isrc: extractString(blob, "isrc")?.trim() || undefined,
    originSourceId: extractString(blob, "originSourceID")?.trim() || undefined,
    providerTrackId:
      uuid || titleId || options.rowKey || String(options.rowId ?? "latest"),
    sessionUuid: sessionUuid || undefined,
    sourceUris,
    startedAt,
    title,
    titleId,
    uri: sourceUris.find((value) => value.startsWith("file://")),
  };
}

function readDjayQueue(
  database: DatabaseSync,
  playedTitleIds: string[],
): TrackTimelineItem[] {
  let queueRows: Array<{
    data: Uint8Array;
    key: string;
    rowid: number;
  }>;
  try {
    queueRows = database
      .prepare(
        `SELECT rowid, key, data
         FROM database2
         WHERE collection = 'queueItems'`,
      )
      .all() as typeof queueRows;
  } catch {
    return [];
  }
  if (!queueRows.length) return [];

  const byRowId = new Map(queueRows.map((row) => [row.rowid, row] as const));
  const orderedRowIds = readDjayQueueOrder(database).filter((rowId) =>
    byRowId.has(rowId),
  );
  const orderedRows = (
    orderedRowIds.length
      ? orderedRowIds.map((rowId) => byRowId.get(rowId)!)
      : queueRows.sort((left, right) => left.rowid - right.rowid)
  ).slice(0, 250);

  const queueItems = orderedRows
    .map((row) => readDjayQueueItem(database, row))
    .filter((item): item is { titleId: string; track: TrackTimelineItem } =>
      Boolean(item),
    );
  const playedIndex = playedTitleIds
    .map((titleId) => queueItems.findIndex((item) => item.titleId === titleId))
    .find((index) => index >= 0);
  return queueItems
    .slice(playedIndex === undefined ? 0 : playedIndex + 1)
    .map((item) => item.track);
}

function readDjayQueueOrder(database: DatabaseSync): number[] {
  let pages: Array<{
    data: Uint8Array;
    pageKey: string;
    prevPageKey: string | null;
  }>;
  try {
    pages = database
      .prepare(
        `SELECT pageKey, prevPageKey, data
         FROM view_queueView_page
         WHERE "group" = 'queue-default'`,
      )
      .all() as typeof pages;
  } catch {
    return [];
  }

  const nextByPrevious = new Map<string, (typeof pages)[number]>();
  for (const page of pages) {
    nextByPrevious.set(page.prevPageKey ?? "", page);
  }
  const ordered: number[] = [];
  const visited = new Set<string>();
  let page = nextByPrevious.get("");
  while (page && !visited.has(page.pageKey)) {
    visited.add(page.pageKey);
    const data = Buffer.from(page.data);
    for (let offset = 0; offset + 8 <= data.length; offset += 8) {
      const rowId = data.readBigUInt64LE(offset);
      if (rowId <= BigInt(Number.MAX_SAFE_INTEGER)) ordered.push(Number(rowId));
    }
    page = nextByPrevious.get(page.pageKey);
  }
  return ordered;
}

function readDjayQueueItem(
  database: DatabaseSync,
  row: { data: Uint8Array; key: string; rowid: number },
): { titleId: string; track: TrackTimelineItem } | null {
  const blob = Buffer.from(row.data);
  const titleId = extractTitleId(blob);
  if (!titleId) return null;
  const originSourceId = extractString(blob, "originSourceID")?.trim();
  const mediaItem = readDjayMediaItem(database, titleId);
  if (!mediaItem) return null;
  const fileUri = mediaItem.sourceUris.find((value) =>
    value.startsWith("file://"),
  );
  const track = withDjTrackIdentity({
    album: mediaItem.album,
    id: `djay:${row.key || titleId}`,
    artists: mediaItem.artist ? [mediaItem.artist] : [],
    bpm: mediaItem.bpm,
    confidence: 0.76,
    durationMs: mediaItem.durationMs,
    genre: mediaItem.genre,
    isrc: mediaItem.isrc,
    providerId: "djay",
    providerTrackId: titleId,
    source: "queue",
    sourceText: originSourceId
      ? `djay Queue (${originSourceId})`
      : "djay Queue",
    title: mediaItem.title,
    uri: fileUri ? fileUriToPath(fileUri) : mediaItem.sourceUris[0],
  });
  return { titleId, track };
}

function readDjayMediaItem(
  database: DatabaseSync,
  titleId: string,
): {
  album?: string;
  artist: string;
  bpm?: number;
  durationMs?: number;
  genre?: string;
  isrc?: string;
  sourceUris: string[];
  title: string;
} | null {
  const row = database
    .prepare(
      `SELECT database2.data, secondaryIndex_mediaItemIndex.bpm
       FROM secondaryIndex_mediaItemIndex
       JOIN database2 ON database2.rowid = secondaryIndex_mediaItemIndex.rowid
       WHERE secondaryIndex_mediaItemIndex.titleID = ?
       LIMIT 1`,
    )
    .get(titleId) as { bpm: number | null; data: Uint8Array } | undefined;
  if (!row) return null;
  const blob = Buffer.from(row.data);
  const title = extractString(blob, "title")?.trim() ?? "";
  if (!title) return null;
  const durationSeconds = extractDouble(blob, "duration");
  return {
    album: extractString(blob, "album")?.trim() || undefined,
    artist: extractString(blob, "artist")?.trim() ?? "",
    bpm: row.bpm && row.bpm > 0 ? row.bpm : undefined,
    durationMs:
      durationSeconds !== undefined && durationSeconds > 0
        ? Math.round(durationSeconds * 1_000)
        : undefined,
    genre: extractString(blob, "genre")?.trim() || undefined,
    isrc: extractString(blob, "isrc")?.trim() || undefined,
    sourceUris: readDjaySourceUris(database, titleId),
    title,
  };
}

function readDjaySourceUris(database: DatabaseSync, titleId: string): string[] {
  const location = database
    .prepare(
      `SELECT data
       FROM database2
       WHERE collection IN (
         'localMediaItemLocations',
         'globalMediaItemLocations'
       ) AND key = ?
       LIMIT 1`,
    )
    .get(titleId) as { data: Uint8Array } | undefined;
  return location ? extractSourceUris(Buffer.from(location.data)) : [];
}

function readDjaySessionTitleIds(
  database: DatabaseSync,
  sessionUuid: string,
): string[] {
  const rows = database
    .prepare(
      `SELECT data
       FROM database2
       WHERE collection = 'historySessionItems'
       ORDER BY rowid DESC
       LIMIT 250`,
    )
    .all() as Array<{ data: Uint8Array }>;
  return rows.flatMap((row) => {
    const blob = Buffer.from(row.data);
    if (extractString(blob, "sessionUUID")?.trim() !== sessionUuid) return [];
    const titleId = extractTitleId(blob);
    return titleId ? [titleId] : [];
  });
}

function toTimelineItem(history: DjayHistoryRecord): TrackTimelineItem {
  const fileUri = history.sourceUris.find((value) =>
    value.startsWith("file://"),
  );
  const localPath = fileUri ? fileUriToPath(fileUri) : undefined;
  return withDjTrackIdentity({
    id: `djay:${history.providerTrackId}`,
    artists: history.artist ? [history.artist] : [],
    confidence: 0.84,
    deck: history.deckNumber,
    durationMs: history.durationMs,
    isOnAir: true,
    isPlaying: true,
    isrc: history.isrc,
    providerId: "djay",
    providerTrackId: history.providerTrackId,
    source: "current",
    sourceText: history.originSourceId
      ? `djay History (${history.originSourceId})`
      : "djay History",
    title: history.title,
    uri: localPath ?? history.uri,
  });
}

function isLikelyCurrent(history: DjayHistoryRecord, nowMs: number): boolean {
  const startedAt = history.startedAt?.getTime();
  if (!startedAt || startedAt > nowMs + 60_000) return false;
  const durationMs = history.durationMs ?? FALLBACK_TRACK_DURATION_MS;
  return nowMs <= startedAt + durationMs + CURRENT_TRACK_GRACE_MS;
}

function extractString(blob: Buffer, key: string): string | undefined {
  const keyPosition = findKey(blob, key);
  if (keyPosition < 2 || blob[keyPosition - 1] !== 0) return undefined;
  const valueEnd = keyPosition - 1;
  const scanStart = Math.max(0, valueEnd - MAX_STRING_SCAN_BYTES);
  for (let index = valueEnd - 1; index >= scanStart; index -= 1) {
    if (blob[index] !== STRING_TAG) continue;
    const value = blob.subarray(index + 1, valueEnd);
    if (isPrintableUtf8(value)) return value.toString("utf8");
  }
  return undefined;
}

function extractDouble(blob: Buffer, key: string): number | undefined {
  const keyPosition = findKey(blob, key);
  if (keyPosition < 8) return undefined;
  const value = blob.readDoubleLE(keyPosition - 8);
  return Number.isFinite(value) ? value : undefined;
}

function extractDate(blob: Buffer, key: string): Date | undefined {
  const seconds = extractDouble(blob, key);
  if (seconds === undefined) return undefined;
  const date = new Date(CF_ABSOLUTE_TIME_EPOCH_MS + seconds * 1_000);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function extractTitleId(blob: Buffer): string | undefined {
  const marker = Buffer.concat([
    Buffer.from([0x2b, STRING_TAG]),
    Buffer.from("ADCMediaItemTitleID", "ascii"),
    Buffer.from([0]),
  ]);
  const markerPosition = blob.indexOf(marker);
  const valueStart = markerPosition + marker.length;
  if (markerPosition < 0 || blob[valueStart] !== STRING_TAG) return undefined;
  const valueEnd = blob.indexOf(0, valueStart + 1);
  if (valueEnd < 0) return undefined;
  const value = blob.subarray(valueStart + 1, valueEnd).toString("ascii");
  return /^[0-9a-f]{32}$/.test(value) ? value : undefined;
}

function extractSourceUris(blob: Buffer): string[] {
  const keyPosition = findKey(blob, "sourceURIs");
  if (keyPosition < 0) return [];
  const result: string[] = [];
  for (let index = 0; index < keyPosition - 2; index += 1) {
    if (blob[index] !== 0x21 || blob[index + 1] !== STRING_TAG) continue;
    const valueStart = index + 2;
    const valueEnd = blob.indexOf(0, valueStart);
    if (valueEnd < 0) break;
    const value = blob.subarray(valueStart, valueEnd).toString("utf8");
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) result.push(value);
    index = valueEnd;
  }
  return result;
}

function findKey(blob: Buffer, key: string): number {
  return blob.indexOf(
    Buffer.concat([
      Buffer.from([STRING_TAG]),
      Buffer.from(key, "ascii"),
      Buffer.from([0]),
    ]),
  );
}

function isPrintableUtf8(value: Buffer): boolean {
  return value.every(
    (byte) => byte === 0x09 || (byte >= 0x20 && byte < 0x7f) || byte >= 0x80,
  );
}

function fileUriToPath(uri: string): string | undefined {
  try {
    const url = new URL(uri);
    return decodeURIComponent(url.pathname);
  } catch {
    return undefined;
  }
}

function publicError(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}
