import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "./sqliteDatabase";
import type { MediaClip, OperatorControls } from "./playerState";
import { ensureLibraryManagementSchema } from "./libraryManagement";
import {
  rowLooksLikeDemoFallback,
  rowMatchesPlaylistSafety,
  type LibraryRow,
} from "./libraryPlaylistSafety";
import { dedupeSemanticLibraryRows } from "./librarySemanticDedupe";
import { libraryTrackLinkSql } from "./libraryTrackLinks";
import {
  clampNumber,
  createEmptyStatus,
  type SegmentRow,
  interleaveClipGroups,
  isInside,
  isSafeAssetId,
  libraryPreviewSources,
  openReadOnlyDatabase,
  readSegmentsForRows,
  readStatusCounts,
  rowToClip,
  rowToClips,
} from "./libraryRows";

export type LibraryPlaylist = {
  clips: MediaClip[];
  status: OperatorControls["libraryStatus"];
  databasePath: string;
};

const defaultNetworkMinDurationSeconds = 10;
const defaultNetworkMaxDurationSeconds = 420;
const defaultNetworkMinMotion = 0.035;
const defaultNetworkMinSceneCuts = 2;
const defaultMaxSegmentsPerAsset = 1;
const maxLibraryLoadLimit = 500;

export type LoadLibraryOptions = {
  runtimeRoot: string;
  playlistSafeOnly?: boolean;
  minQualityScore?: number;
  minNetworkDurationSeconds?: number;
  maxNetworkDurationSeconds?: number;
  minNetworkMotion?: number;
  minNetworkSceneCuts?: number;
  expandSegments?: boolean;
  maxSegmentsPerAsset?: number;
  limit?: number;
  mediaUrlForAsset: (
    assetId: string,
    kind: "proxy" | "poster" | "thumbnail",
  ) => string;
};

export function loadLibraryPlaylist(
  options: LoadLibraryOptions,
): LibraryPlaylist {
  const runtimeRoot = path.resolve(options.runtimeRoot);
  const databasePath = path.join(runtimeRoot, "library.sqlite3");
  const cacheRoot = path.join(runtimeRoot, "cache");
  const minQualityScore = clampNumber(options.minQualityScore ?? 0, 0, 1);
  const playlistSafeOnly = options.playlistSafeOnly ?? true;
  const minNetworkDurationSeconds = clampNumber(
    options.minNetworkDurationSeconds ?? defaultNetworkMinDurationSeconds,
    0,
    3600,
  );
  const rawMaxNetworkDurationSeconds = clampNumber(
    options.maxNetworkDurationSeconds ?? defaultNetworkMaxDurationSeconds,
    0,
    3600,
  );
  const maxNetworkDurationSeconds =
    rawMaxNetworkDurationSeconds > 0
      ? Math.max(minNetworkDurationSeconds, rawMaxNetworkDurationSeconds)
      : 0;
  const minNetworkMotion = clampNumber(
    options.minNetworkMotion ?? defaultNetworkMinMotion,
    0,
    1,
  );
  const minNetworkSceneCuts = Math.max(
    0,
    Math.floor(options.minNetworkSceneCuts ?? defaultNetworkMinSceneCuts),
  );
  const limit = Math.max(
    1,
    Math.min(maxLibraryLoadLimit, Math.floor(options.limit ?? 200)),
  );
  const expandSegments = Boolean(options.expandSegments);
  const maxSegmentsPerAsset = Math.max(
    1,
    Math.min(
      8,
      Math.floor(options.maxSegmentsPerAsset ?? defaultMaxSegmentsPerAsset),
    ),
  );
  const status = createEmptyStatus("library");

  if (!fs.existsSync(databasePath)) {
    return { clips: [], status, databasePath };
  }

  let database: DatabaseSync | null = null;

  try {
    ensureLibraryManagementSchema(runtimeRoot);
    database = openReadOnlyDatabase(databasePath);
    const counts = readStatusCounts(database);
    const trackLinks = libraryTrackLinkSql(database);
    const rows = database
      .prepare(
        `
        SELECT
          assets.id,
          assets.title,
          assets.provider_id,
          assets.duration_seconds,
          CASE
            WHEN json_extract(assets.metadata_json, '$.proxy_frame_rate_mode') = 'cfr'
              AND json_extract(assets.metadata_json, '$.proxy_frame_rate') > 0
              THEN MIN(60, json_extract(assets.metadata_json, '$.proxy_frame_rate'))
            WHEN assets.fps > 60.5 THEN 60
            WHEN assets.fps > 0 THEN assets.fps
            ELSE json_extract(assets.metadata_json, '$.effective_fps')
          END AS fps,
          assets.motion,
          json_extract(assets.metadata_json, '$.scene_cut_count') AS scene_cut_count,
          assets.score,
          assets.quality_score,
          assets.proxy_path,
          assets.poster_path,
          assets.folder_id,
          assets.created_at,
          assets.updated_at,
          assets.metadata_json,
          ${trackLinks.select},
          library_folders.name AS folder_name,
          GROUP_CONCAT(tags.label) AS tags
        FROM assets
        LEFT JOIN library_folders ON library_folders.id = assets.folder_id
        LEFT JOIN asset_tags ON asset_tags.asset_id = assets.id
        LEFT JOIN tags ON tags.id = asset_tags.tag_id
        ${trackLinks.join}
        WHERE assets.status = 'ready'
          AND assets.proxy_path IS NOT NULL
          AND assets.quality_score >= ?
        GROUP BY assets.id
        ORDER BY assets.quality_score DESC, assets.score DESC, assets.updated_at DESC
        LIMIT ?
        `,
      )
      .all(minQualityScore, limit) as LibraryRow[];
    const safeRowsBeforeDedupe = rows
      .filter((row) => !rowLooksLikeDemoFallback(row))
      .filter((row) =>
        rowMatchesPlaylistSafety(row, {
          maxNetworkDurationSeconds,
          minNetworkDurationSeconds,
          minNetworkMotion,
          minNetworkSceneCuts,
          playlistSafeOnly,
        }),
      );
    const semanticDedupe = dedupeSemanticLibraryRows(safeRowsBeforeDedupe);
    const safeRows = semanticDedupe.rows;
    const segments = expandSegments
      ? readSegmentsForRows(database, safeRows, maxSegmentsPerAsset)
      : new Map<string, SegmentRow[]>();
    const clipGroups = safeRows.map((row) =>
      rowToClips(row, {
        cacheRoot,
        mediaUrlForAsset: options.mediaUrlForAsset,
        fallbackSegmentCount: expandSegments ? maxSegmentsPerAsset : 0,
        segments: segments.get(row.id) ?? [],
      }),
    );
    const clips = expandSegments
      ? interleaveClipGroups(clipGroups)
      : clipGroups.flat();

    return {
      clips,
      databasePath,
      status: {
        readyCount: expandSegments ? clips.length : safeRows.length,
        duplicateCount: counts.duplicate + semanticDedupe.duplicateCount,
        errorCount: counts.error,
        networkRequired: false,
        discoveryStatus: "idle",
        activeSource: "library",
      },
    };
  } catch {
    return {
      clips: [],
      databasePath,
      status: {
        ...status,
        discoveryStatus: "error",
        errorCount: 1,
      },
    };
  } finally {
    database?.close();
  }
}

export function loadLibraryAssetClip(
  options: LoadLibraryOptions,
  assetId: string,
): MediaClip | null {
  if (!isSafeAssetId(assetId)) {
    return null;
  }

  const runtimeRoot = path.resolve(options.runtimeRoot);
  const databasePath = path.join(runtimeRoot, "library.sqlite3");
  const cacheRoot = path.join(runtimeRoot, "cache");

  if (!fs.existsSync(databasePath)) {
    return null;
  }

  let database: DatabaseSync | null = null;

  try {
    ensureLibraryManagementSchema(runtimeRoot);
    database = openReadOnlyDatabase(databasePath);
    const trackLinks = libraryTrackLinkSql(database);
    const row = database
      .prepare(
        `
        SELECT
          assets.id,
          assets.title,
          assets.provider_id,
          assets.duration_seconds,
          CASE
            WHEN json_extract(assets.metadata_json, '$.proxy_frame_rate_mode') = 'cfr'
              AND json_extract(assets.metadata_json, '$.proxy_frame_rate') > 0
              THEN MIN(60, json_extract(assets.metadata_json, '$.proxy_frame_rate'))
            WHEN assets.fps > 60.5 THEN 60
            WHEN assets.fps > 0 THEN assets.fps
            ELSE json_extract(assets.metadata_json, '$.effective_fps')
          END AS fps,
          assets.motion,
          json_extract(assets.metadata_json, '$.scene_cut_count') AS scene_cut_count,
          assets.score,
          assets.quality_score,
          assets.proxy_path,
          assets.poster_path,
          assets.folder_id,
          assets.created_at,
            assets.updated_at,
            assets.metadata_json,
            ${trackLinks.select},
            library_folders.name AS folder_name,
            GROUP_CONCAT(tags.label) AS tags
          FROM assets
          LEFT JOIN library_folders ON library_folders.id = assets.folder_id
          LEFT JOIN asset_tags ON asset_tags.asset_id = assets.id
          LEFT JOIN tags ON tags.id = asset_tags.tag_id
          ${trackLinks.join}
          WHERE assets.id = ?
            AND assets.status = 'ready'
          AND assets.proxy_path IS NOT NULL
        GROUP BY assets.id
        LIMIT 1
        `,
      )
      .get(assetId) as LibraryRow | undefined;

    if (!row) {
      return null;
    }

    const previews = libraryPreviewSources(
      row,
      cacheRoot,
      options.mediaUrlForAsset,
    );

    return rowToClip(row, options.mediaUrlForAsset, previews);
  } catch {
    return null;
  } finally {
    database?.close();
  }
}

export function resolveLibraryMediaPath(
  runtimeRoot: string,
  assetId: string,
  kind: "proxy" | "poster" | "thumbnail",
): string | null {
  if (!isSafeAssetId(assetId)) {
    return null;
  }

  const runtimePath = path.resolve(runtimeRoot);
  const databasePath = path.join(runtimePath, "library.sqlite3");
  const cacheRoot = path.join(runtimePath, "cache");

  if (!fs.existsSync(databasePath)) {
    return null;
  }

  const column =
    kind === "proxy"
      ? "proxy_path"
      : kind === "poster"
        ? "poster_path"
        : "thumbnail_path";
  let database: DatabaseSync | null = null;

  try {
    database = openReadOnlyDatabase(databasePath);
    const row = database
      .prepare(
        `
        SELECT ${column} AS media_path
        FROM assets
        WHERE id = ?
          AND status IN ('ready', 'duplicate')
        LIMIT 1
        `,
      )
      .get(assetId) as { media_path?: string } | undefined;
    const mediaPath = row?.media_path ? path.resolve(row.media_path) : "";

    if (
      !mediaPath ||
      !isInside(cacheRoot, mediaPath) ||
      !fs.existsSync(mediaPath)
    ) {
      return null;
    }

    return mediaPath;
  } catch {
    return null;
  } finally {
    database?.close();
  }
}
