import fs from "node:fs";
import type { DatabaseSync } from "./sqliteDatabase";

export const MAX_EVENT_SET_TRACK_LINKS_PER_ASSET = 4;
const BLOCKED_EVENT_SET_POOL_TAGS = [
  "competition",
  "image",
  "light-only",
  "music-video",
  "off-theme",
  "photo",
  "slideshow",
  "slideshow-montage",
  "static",
  "stock-footage",
  "test-pattern",
  "text-heavy-risk",
  "too-dark",
  "tutorial",
  "visualizer",
  "visualizer-strobe",
  "watermark",
  "watermark-risk",
] as const;
const ALWAYS_UNSUITABLE_EVENT_ASSET_PHRASES = [
  "can not walk properly",
  "cannot walk properly",
  "caught drunk",
  "celebrity gossip",
  "editing breakdown",
  "leadership lesson",
  "paparazzi",
  "stormtrooper",
] as const;
const CONTEXTUAL_EVENT_THEME_PHRASES = ["halloween", "zombie"] as const;
const AUTOMATIC_EVENT_LINK_SOURCE_SQL = `(
  links.source IN ('youtube', 'pexels', 'pixabay')
  OR links.source LIKE 'youtube:%'
  OR links.source LIKE 'pexels:%'
  OR links.source LIKE 'pixabay:%'
)`;

export function maintainEventSetPreparationAssets(
  database: DatabaseSync,
  versionId: string,
  enforceReuseLimit = true,
): void {
  pruneUnsuitableEventSetAssets(database, versionId);
  if (enforceReuseLimit) pruneOverusedEventSetTrackLinks(database, versionId);
}

export function pruneUnsuitableEventSetAssets(
  database: DatabaseSync,
  versionId: string,
): { links: number; pool: number } {
  const vjBrief = eventSetVjBrief(database, versionId);
  const blockingTags = blockingTagQuery(database);
  const titleExpression = assetTitleExpression(database);
  const linkRows = database
    .prepare(
      `
      SELECT links.canonical_track_id, links.asset_id, links.source,
        ${titleExpression} AS title,
        ${blockingTags.existsExpression} AS blocked
      FROM event_set_tracks_local AS tracks
      JOIN visual_asset_links AS links
        ON links.canonical_track_id = tracks.canonical_track_id
      JOIN assets ON assets.id = links.asset_id
      WHERE tracks.version_id = ?
        AND ${AUTOMATIC_EVENT_LINK_SOURCE_SQL}
    `,
    )
    .all(...blockingTags.params, versionId) as Array<{
    asset_id: string;
    blocked: number;
    canonical_track_id: string;
    source: string;
    title: string;
  }>;
  const removeLink = database.prepare(`
    DELETE FROM visual_asset_links
    WHERE canonical_track_id = ? AND asset_id = ? AND source = ?
  `);
  let removedLinks = 0;
  for (const row of linkRows) {
    if (!row.blocked && eventSetAssetTitleAllowed(row.title, vjBrief)) continue;
    removeLink.run(row.canonical_track_id, row.asset_id, row.source);
    removedLinks += 1;
  }

  const poolRows = database
    .prepare(
      `
      SELECT pool.asset_id, ${titleExpression} AS title,
        ${blockingTags.existsExpression} AS blocked
      FROM event_set_pool_assets AS pool
      JOIN assets ON assets.id = pool.asset_id WHERE pool.version_id = ?
    `,
    )
    .all(...blockingTags.params, versionId) as Array<{
    asset_id: string;
    blocked: number;
    title: string;
  }>;
  const removePool = database.prepare(`
    DELETE FROM event_set_pool_assets WHERE version_id = ? AND asset_id = ?
  `);
  let removedPool = 0;
  for (const row of poolRows) {
    if (!row.blocked && eventSetAssetTitleAllowed(row.title, vjBrief)) continue;
    removePool.run(versionId, row.asset_id);
    removedPool += 1;
  }
  return { links: removedLinks, pool: removedPool };
}

export function pruneOverusedEventSetTrackLinks(
  database: DatabaseSync,
  versionId: string,
  maxTracksPerAsset = MAX_EVENT_SET_TRACK_LINKS_PER_ASSET,
): number {
  const rows = database
    .prepare(
      `
      SELECT links.canonical_track_id, links.asset_id, links.source
      FROM event_set_tracks_local AS tracks
      JOIN visual_asset_links AS links
        ON links.canonical_track_id = tracks.canonical_track_id
      WHERE tracks.version_id = ?
        AND ${AUTOMATIC_EVENT_LINK_SOURCE_SQL}
      ORDER BY links.asset_id, links.match_score DESC, tracks.position ASC
    `,
    )
    .all(versionId) as Array<{
    asset_id: string;
    canonical_track_id: string;
    source: string;
  }>;
  const tracksByAsset = new Map<string, Set<string>>();
  const remove = database.prepare(`
    DELETE FROM visual_asset_links
    WHERE canonical_track_id = ? AND asset_id = ? AND source = ?
  `);
  let removed = 0;

  for (const row of rows) {
    const tracks = tracksByAsset.get(row.asset_id) ?? new Set<string>();
    tracksByAsset.set(row.asset_id, tracks);
    if (tracks.has(row.canonical_track_id)) continue;
    if (tracks.size < maxTracksPerAsset) {
      tracks.add(row.canonical_track_id);
      continue;
    }
    remove.run(row.canonical_track_id, row.asset_id, row.source);
    removed += 1;
  }
  return removed;
}

export function preparationLinkStats(
  database: DatabaseSync,
  canonicalTrackId: string,
): { count: number; sources: string[] } {
  const blockingTags = blockingTagQuery(database);
  const rows = database
    .prepare(
      `
    SELECT links.asset_id, links.source, assets.proxy_path
    FROM visual_asset_links AS links JOIN assets ON assets.id = links.asset_id
    WHERE links.canonical_track_id = ? AND assets.status = 'ready'
      AND assets.duplicate_of IS NULL
      ${blockingTags.exclusionClause}
    ORDER BY links.match_score DESC
  `,
    )
    .all(canonicalTrackId, ...blockingTags.params) as Array<
    Record<string, unknown>
  >;
  const valid = rows.filter((row) => playableFileExists(row.proxy_path));
  return {
    count: new Set(valid.map((row) => String(row.asset_id))).size,
    sources: [...new Set(valid.map((row) => String(row.source)))].sort(),
  };
}

export function fillPreparationPool(
  database: DatabaseSync,
  versionId: string,
  target: number,
): void {
  const current = validPreparationPoolCount(database, versionId, true);
  if (current >= target) return;
  const vjBrief = eventSetVjBrief(database, versionId);
  const blockingTags = blockingTagQuery(database);
  const titleExpression = assetTitleExpression(database);
  const assets = database
    .prepare(
      `
    SELECT id, provider_id, proxy_path, ${titleExpression} AS title FROM assets
    WHERE status = 'ready' AND duplicate_of IS NULL
      AND proxy_path IS NOT NULL
      ${blockingTags.exclusionClause}
    ORDER BY quality_score DESC, score DESC, created_at DESC LIMIT ?
  `,
    )
    .all(...blockingTags.params, Math.max(target * 4, 100)) as Array<
    Record<string, unknown>
  >;
  const insert = database.prepare(`
    INSERT OR IGNORE INTO event_set_pool_assets (version_id, asset_id, source)
    VALUES (?, ?, ?)
  `);
  for (const asset of assets.filter(
    (row) =>
      playableFileExists(row.proxy_path) &&
      eventSetAssetTitleAllowed(String(row.title ?? ""), vjBrief),
  )) {
    insert.run(versionId, String(asset.id), String(asset.provider_id));
    if (poolRowCount(database, versionId) >= target) break;
  }
}

export function eventSetAssetTitleAllowed(
  title: string,
  vjBrief: string,
): boolean {
  const normalizedTitle = normalizeQualityText(title);
  const normalizedBrief = normalizeQualityText(vjBrief);
  if (
    ALWAYS_UNSUITABLE_EVENT_ASSET_PHRASES.some((phrase) =>
      normalizedTitle.includes(phrase),
    )
  ) {
    return false;
  }
  if (!normalizedBrief) return true;
  return !CONTEXTUAL_EVENT_THEME_PHRASES.some(
    (phrase) =>
      normalizedTitle.includes(phrase) && !normalizedBrief.includes(phrase),
  );
}

export function validPreparationPoolCount(
  database: DatabaseSync,
  versionId: string,
  removeMissing: boolean,
): number {
  const blockingTags = blockingTagQuery(database);
  const rows = database
    .prepare(
      `
    SELECT pool.asset_id, assets.proxy_path,
      ${blockingTags.existsExpression} AS blocked
    FROM event_set_pool_assets AS pool
    JOIN assets ON assets.id = pool.asset_id WHERE pool.version_id = ?
      AND assets.status = 'ready' AND assets.duplicate_of IS NULL
  `,
    )
    .all(...blockingTags.params, versionId) as Array<Record<string, unknown>>;
  const missing = rows.filter(
    (row) => Boolean(row.blocked) || !playableFileExists(row.proxy_path),
  );
  if (removeMissing && missing.length) {
    const remove = database.prepare(`
      DELETE FROM event_set_pool_assets WHERE version_id = ? AND asset_id = ?
    `);
    for (const row of missing) remove.run(versionId, String(row.asset_id));
  }
  return rows.length - missing.length;
}

export function preparationCounts(
  database: DatabaseSync,
  jobId: string,
  versionId: string,
): { readyTracks: number; totalTracks: number; poolReady: number } {
  const track = database
    .prepare(
      `
    SELECT count(*) AS total,
      sum(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) AS ready
    FROM event_set_preparation_tasks WHERE job_id = ?
  `,
    )
    .get(jobId) as { total: number; ready: number | null };
  return {
    readyTracks: Number(track.ready ?? 0),
    totalTracks: Number(track.total),
    poolReady: validPreparationPoolCount(database, versionId, false),
  };
}

function poolRowCount(database: DatabaseSync, versionId: string): number {
  const row = database
    .prepare(
      `
    SELECT count(*) AS count FROM event_set_pool_assets WHERE version_id = ?
  `,
    )
    .get(versionId) as { count: number };
  return Number(row.count);
}

function eventSetVjBrief(database: DatabaseSync, versionId: string): string {
  const row = database
    .prepare("SELECT vj_brief FROM event_set_versions_local WHERE id = ?")
    .get(versionId) as { vj_brief?: string } | undefined;
  return String(row?.vj_brief ?? "");
}

function blockingTagQuery(database: DatabaseSync): {
  exclusionClause: string;
  existsExpression: string;
  params: string[];
} {
  const row = database
    .prepare(
      `
      SELECT count(*) AS count FROM sqlite_schema
      WHERE type = 'table' AND name IN ('asset_tags', 'tags')
    `,
    )
    .get() as { count: number };
  if (Number(row.count) !== 2) {
    return { exclusionClause: "", existsExpression: "0", params: [] };
  }
  const placeholders = BLOCKED_EVENT_SET_POOL_TAGS.map(() => "?").join(", ");
  const existsExpression = `EXISTS (
    SELECT 1 FROM asset_tags JOIN tags ON tags.id = asset_tags.tag_id
    WHERE asset_tags.asset_id = assets.id AND tags.label IN (${placeholders})
  )`;
  return {
    exclusionClause: `AND NOT ${existsExpression}`,
    existsExpression,
    params: [...BLOCKED_EVENT_SET_POOL_TAGS],
  };
}

function assetTitleExpression(database: DatabaseSync): string {
  const columns = database.prepare("PRAGMA table_info(assets)").all() as Array<{
    name: string;
  }>;
  return columns.some((column) => column.name === "title")
    ? "assets.title"
    : "assets.source_path";
}

function normalizeQualityText(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

function playableFileExists(value: unknown): boolean {
  return typeof value === "string" && value.length > 0 && fs.existsSync(value);
}
