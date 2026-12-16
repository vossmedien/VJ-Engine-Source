import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import type { MediaClip, OperatorControls } from "./playerState";
import { libraryClipTrackMetadata } from "./libraryClipTrackMetadata";
import { tableExists } from "./libraryTrackLinks";
import { playlistReviewTags, type LibraryRow } from "./libraryPlaylistSafety";
import { selectLibraryPlaybackSegments } from "./librarySegmentWindows";

export type SegmentMap = Map<string, SegmentRow[]>;

export type SegmentRow = {
  id: string;
  asset_id: string;
  start_seconds: number;
  end_seconds: number;
  duration_seconds: number;
  score: number;
  metadata_json: string | null;
};

export type StatusRow = {
  status: string;
  count: number;
};

export const defaultMinSegmentSeconds = 5.0;

export const defaultMaxSegmentSeconds = 24;

import { segmentClipMetadata } from "./segmentClipMetadata";

export function openReadOnlyDatabase(databasePath: string): DatabaseSync {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  database.exec("PRAGMA busy_timeout = 2500");
  return database;
}

export function libraryPreviewSources(
  row: LibraryRow,
  cacheRoot: string,
  mediaUrlForAsset: (
    assetId: string,
    kind: "proxy" | "poster" | "thumbnail",
  ) => string,
): { posterSrc?: string; thumbnailSrc?: string } {
  const posterPath = row.poster_path ? path.resolve(row.poster_path) : "";
  const thumbnailPath = path.join(cacheRoot, "assets", row.id, "thumbnail.jpg");
  const hasPoster = Boolean(
    posterPath && isInside(cacheRoot, posterPath) && fs.existsSync(posterPath),
  );
  const hasThumbnail = Boolean(
    isInside(cacheRoot, thumbnailPath) && fs.existsSync(thumbnailPath),
  );
  const posterSrc = hasPoster ? mediaUrlForAsset(row.id, "poster") : undefined;

  return {
    posterSrc,
    thumbnailSrc: hasThumbnail
      ? mediaUrlForAsset(row.id, "thumbnail")
      : posterSrc,
  };
}

export function rowToClips(
  row: LibraryRow,
  options: {
    cacheRoot: string;
    fallbackSegmentCount: number;
    mediaUrlForAsset: (
      assetId: string,
      kind: "proxy" | "poster" | "thumbnail",
    ) => string;
    segments: SegmentRow[];
  },
): MediaClip[] {
  const proxyPath = path.resolve(row.proxy_path);

  if (
    !isSafeAssetId(row.id) ||
    !isInside(options.cacheRoot, proxyPath) ||
    !fs.existsSync(proxyPath)
  ) {
    return [];
  }

  const previews = libraryPreviewSources(
    row,
    options.cacheRoot,
    options.mediaUrlForAsset,
  );
  const assetClip = rowToClip(row, options.mediaUrlForAsset, previews);
  const segments = selectLibraryPlaybackSegments({
    assetId: row.id,
    durationSeconds: row.duration_seconds,
    fallbackSegmentCount: options.fallbackSegmentCount,
    qualityScore: row.quality_score,
    score: row.score,
    segments: options.segments,
  });
  const segmentClips = segments.map((segment) =>
    rowToSegmentClip(row, {
      posterSrc: assetClip.posterSrc,
      thumbnailSrc: assetClip.thumbnailSrc,
      segment,
      src: assetClip.src,
    }),
  );

  return segmentClips.length ? segmentClips : [assetClip];
}

export function rowToClip(
  row: LibraryRow,
  mediaUrlForAsset: (
    assetId: string,
    kind: "proxy" | "poster" | "thumbnail",
  ) => string,
  previews: { posterSrc?: string; thumbnailSrc?: string },
): MediaClip {
  const fps = positiveFps(row.fps);
  const proxyContract = libraryProxyCfrContract(row);
  return {
    id: row.id,
    assetId: row.id,
    title: row.title || row.id,
    src: mediaUrlForAsset(row.id, "proxy"),
    ...previews,
    durationSeconds: clampNumber(row.duration_seconds, 1, 3600),
    ...(proxyContract
      ? {
          fps: proxyContract.frameRate,
          proxyFrameRateMode: proxyContract.frameRateMode,
          proxySha256: proxyContract.sha256,
        }
      : fps
        ? { fps }
        : {}),
    source: "provider",
    providerId: row.provider_id,
    folderId: row.folder_id ?? undefined,
    folderName: row.folder_name ?? undefined,
    createdAt: row.created_at ?? undefined,
    updatedAt: row.updated_at ?? undefined,
    qualityScore: clampNumber(row.quality_score || row.score || 0, 0, 1),
    tags: playlistReviewTags(row),
    ...libraryClipTrackMetadata(row),
  };
}

export function rowToSegmentClip(
  row: LibraryRow,
  options: {
    posterSrc?: string;
    thumbnailSrc?: string;
    segment: SegmentRow;
    src: string;
  },
): MediaClip {
  const segment = options.segment;
  const fps = positiveFps(row.fps);
  const proxyContract = libraryProxyCfrContract(row);
  const segmentStartSeconds = clampNumber(
    segment.start_seconds,
    0,
    row.duration_seconds,
  );
  const segmentEndSeconds = clampNumber(
    segment.end_seconds,
    segmentStartSeconds,
    row.duration_seconds,
  );
  const segmentDurationSeconds = Math.max(
    1,
    segmentEndSeconds - segmentStartSeconds,
  );

  return {
    id: `${row.id}:seg:${segment.id}`,
    assetId: row.id,
    segmentId: segment.id,
    segmentStartSeconds: roundSeconds(segmentStartSeconds),
    segmentEndSeconds: roundSeconds(segmentEndSeconds),
    ...segmentClipMetadata(segment),
    assetDurationSeconds: clampNumber(row.duration_seconds, 1, 3600),
    title: `${row.title || row.id} · ${formatSegmentRange(
      segmentStartSeconds,
      segmentEndSeconds,
    )}`,
    src: options.src,
    posterSrc: options.posterSrc,
    thumbnailSrc: options.thumbnailSrc,
    durationSeconds: roundSeconds(segmentDurationSeconds),
    ...(proxyContract
      ? {
          fps: proxyContract.frameRate,
          proxyFrameRateMode: proxyContract.frameRateMode,
          proxySha256: proxyContract.sha256,
        }
      : fps
        ? { fps }
        : {}),
    source: "provider",
    providerId: row.provider_id,
    folderId: row.folder_id ?? undefined,
    folderName: row.folder_name ?? undefined,
    createdAt: row.created_at ?? undefined,
    updatedAt: row.updated_at ?? undefined,
    qualityScore: clampNumber(
      Math.max(row.quality_score || row.score || 0, segment.score || 0),
      0,
      1,
    ),
    tags: [...playlistReviewTags(row), "segment"],
    ...libraryClipTrackMetadata(row),
  };
}

export function positiveFps(value: unknown): number | undefined {
  const fps = Number(value);
  return Number.isFinite(fps) && fps > 0 ? Math.min(240, fps) : undefined;
}

export function libraryProxyCfrContract(row: LibraryRow): {
  frameRate: number;
  frameRateMode: "cfr";
  sha256: string;
} | null {
  try {
    const metadata = JSON.parse(row.metadata_json ?? "{}") as {
      proxy_frame_rate?: unknown;
      proxy_frame_rate_mode?: unknown;
      proxy_sha256?: unknown;
    };
    const frameRate = positiveFps(metadata.proxy_frame_rate);
    const sha256 = metadata.proxy_sha256;

    if (
      metadata.proxy_frame_rate_mode !== "cfr" ||
      !frameRate ||
      frameRate > 60 ||
      typeof sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(sha256)
    ) {
      return null;
    }

    return { frameRate, frameRateMode: "cfr", sha256 };
  } catch {
    return null;
  }
}

export function interleaveClipGroups(groups: MediaClip[][]): MediaClip[] {
  const clips: MediaClip[] = [];
  const maxGroupLength = groups.reduce(
    (maxLength, group) => Math.max(maxLength, group.length),
    0,
  );

  for (let index = 0; index < maxGroupLength; index += 1) {
    for (const group of groups) {
      const clip = group[index];

      if (clip) {
        clips.push(clip);
      }
    }
  }

  return clips;
}

export function readSegmentsForRows(
  database: DatabaseSync,
  rows: LibraryRow[],
  maxSegmentsPerAsset: number,
): SegmentMap {
  const ids = rows.map((row) => row.id).filter(isSafeAssetId);

  if (!ids.length || !tableExists(database, "segments")) {
    return new Map();
  }

  const placeholders = ids.map(() => "?").join(", ");
  const rowsByAsset = new Map<string, SegmentRow[]>();
  const segmentRows = database
    .prepare(
      `
      SELECT
        id,
        asset_id,
        start_seconds,
        end_seconds,
        duration_seconds,
        score,
        metadata_json
      FROM segments
      WHERE asset_id IN (${placeholders})
        AND duration_seconds >= ?
        AND duration_seconds <= ?
      ORDER BY asset_id, score DESC, start_seconds ASC
      `,
    )
    .all(
      ...ids,
      defaultMinSegmentSeconds,
      defaultMaxSegmentSeconds,
    ) as SegmentRow[];

  for (const segment of segmentRows) {
    if (!isSafeSegmentId(segment.id) || !isSafeAssetId(segment.asset_id)) {
      continue;
    }

    const currentSegments = rowsByAsset.get(segment.asset_id) ?? [];

    if (currentSegments.length >= maxSegmentsPerAsset) {
      continue;
    }

    currentSegments.push(segment);
    rowsByAsset.set(segment.asset_id, currentSegments);
  }

  return rowsByAsset;
}

export function readStatusCounts(database: DatabaseSync): {
  ready: number;
  duplicate: number;
  error: number;
} {
  const counts = { ready: 0, duplicate: 0, error: 0 };
  const rows = database
    .prepare("SELECT status, COUNT(*) AS count FROM assets GROUP BY status")
    .all() as StatusRow[];

  for (const row of rows) {
    if (
      row.status === "ready" ||
      row.status === "duplicate" ||
      row.status === "error"
    ) {
      counts[row.status] = Number(row.count);
    }
  }

  return counts;
}

export function createEmptyStatus(
  activeSource: "demo" | "library",
): OperatorControls["libraryStatus"] {
  return {
    readyCount: 0,
    duplicateCount: 0,
    errorCount: 0,
    networkRequired: false,
    discoveryStatus: "idle",
    activeSource,
  };
}

export function formatSegmentRange(
  startSeconds: number,
  endSeconds: number,
): string {
  return `${formatSegmentTime(startSeconds)}-${formatSegmentTime(endSeconds)}`;
}

export function formatSegmentTime(seconds: number): string {
  const rounded = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(rounded / 60);
  const remainingSeconds = rounded % 60;

  return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

export function roundSeconds(value: number): number {
  return Number(value.toFixed(3));
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }

  return Math.min(max, Math.max(min, value));
}

export function isInside(root: string, candidate: string): boolean {
  const relativePath = path.relative(
    realPathOrResolved(root),
    realPathOrResolved(candidate),
  );
  return (
    relativePath === "" ||
    (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))
  );
}

export function realPathOrResolved(value: string): string {
  try {
    return fs.realpathSync.native(value);
  } catch {
    return path.resolve(value);
  }
}

export function isSafeAssetId(value: string): boolean {
  return /^[a-zA-Z0-9_-]{3,96}$/.test(value);
}

export function isSafeSegmentId(value: string): boolean {
  return /^[a-zA-Z0-9_.:-]{3,128}$/.test(value);
}
