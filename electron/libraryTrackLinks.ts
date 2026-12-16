import { DatabaseSync } from "./sqliteDatabase";
import { collectTrackLabels } from "./libraryContextMetadata";
import type {
  LibraryTrackLink,
  LibraryTrackLinkSource,
  LibraryTrackLinkSourceKind,
} from "./libraryTrackLinkTypes";

export type LibraryTrackLinkSql = {
  join: string;
  select: string;
};

export function libraryTrackLinkSql(
  database: DatabaseSync,
): LibraryTrackLinkSql {
  if (!tableExists(database, "visual_asset_links")) {
    return {
      join: "",
      select:
        "NULL AS track_ids, NULL AS track_contexts, NULL AS track_links_json, 0 AS track_link_revision, 0 AS track_links_authoritative",
    };
  }

  const revisionSelect = tableExists(database, "visual_asset_link_revisions")
    ? `COALESCE((
        SELECT revision
        FROM visual_asset_link_revisions
        WHERE asset_id = assets.id
      ), 0)`
    : "0";
  const authoritativeSelect = tableExists(
    database,
    "visual_asset_link_revisions",
  )
    ? `CASE WHEN
        EXISTS (
          SELECT 1
          FROM visual_asset_links
          WHERE asset_id = assets.id
        )
        OR EXISTS (
          SELECT 1
          FROM visual_asset_link_revisions
          WHERE asset_id = assets.id
        )
      THEN 1 ELSE 0 END`
    : `CASE WHEN EXISTS (
        SELECT 1
        FROM visual_asset_links
        WHERE asset_id = assets.id
      ) THEN 1 ELSE 0 END`;

  return {
    join: `
      LEFT JOIN (
        SELECT
          links.asset_id,
          GROUP_CONCAT(DISTINCT identifiers.track_id) AS track_ids,
          (
            SELECT GROUP_CONCAT(context_json, char(31))
            FROM visual_asset_links AS contexts
            WHERE contexts.asset_id = links.asset_id
          ) AS track_contexts
        FROM visual_asset_links AS links
        JOIN (
          SELECT id AS canonical_track_id, id AS track_id
          FROM canonical_tracks
          UNION
          SELECT canonical_track_id, value AS track_id
          FROM track_identifiers
          WHERE identifier_type IN ('id', 'source-id', 'track-id')
        ) AS identifiers
          ON identifiers.canonical_track_id = links.canonical_track_id
        GROUP BY links.asset_id
      ) track_links ON track_links.asset_id = assets.id
    `,
    select: `
      track_links.track_ids AS track_ids,
      track_links.track_contexts AS track_contexts,
      (
        SELECT json_group_array(json_object(
          'canonicalTrackId', records.canonical_track_id,
          'title', canonical.title,
          'artist', canonical.artist,
          'source', records.source,
          'score', records.match_score,
          'createdFrom', records.created_from,
          'trackIds', json(COALESCE((
            SELECT json_group_array(value)
            FROM (
              SELECT canonical.id AS value
              UNION
              SELECT identifiers.value AS value
              FROM track_identifiers AS identifiers
              WHERE identifiers.canonical_track_id = canonical.id
                AND identifiers.identifier_type IN ('id', 'source-id', 'track-id')
            )
          ), '[]'))
        ))
        FROM visual_asset_links AS records
        JOIN canonical_tracks AS canonical
          ON canonical.id = records.canonical_track_id
        WHERE records.asset_id = assets.id
      ) AS track_links_json,
      ${revisionSelect} AS track_link_revision,
      ${authoritativeSelect} AS track_links_authoritative
    `,
  };
}

type RawTrackLinkRecord = {
  canonicalTrackId?: unknown;
  title?: unknown;
  artist?: unknown;
  source?: unknown;
  score?: unknown;
  createdFrom?: unknown;
  trackIds?: unknown;
};

export function parseLibraryTrackLinks(
  rawTrackLinks: string | null,
): LibraryTrackLink[] | undefined {
  if (!rawTrackLinks) return undefined;

  let records: RawTrackLinkRecord[];
  try {
    const parsed = JSON.parse(rawTrackLinks) as unknown;
    if (!Array.isArray(parsed)) return undefined;
    records = parsed.filter(isRecord) as RawTrackLinkRecord[];
  } catch {
    return undefined;
  }

  const links = new Map<string, LibraryTrackLink>();
  for (const record of records) {
    const canonicalTrackId = cleanTrackId(record.canonicalTrackId);
    const sourceId = cleanSourceId(record.source);
    if (!canonicalTrackId || !sourceId) continue;

    const title = cleanText(record.title, 300) || canonicalTrackId;
    const artist = cleanText(record.artist, 300);
    const source: LibraryTrackLinkSource = {
      id: sourceId,
      kind: trackLinkSourceKind(sourceId),
      score: cleanScore(record.score),
      ...(cleanText(record.createdFrom, 300)
        ? { createdFrom: cleanText(record.createdFrom, 300) }
        : {}),
    };
    const trackIds = [
      canonicalTrackId,
      ...(Array.isArray(record.trackIds)
        ? record.trackIds.map(cleanTrackId).filter(Boolean)
        : []),
    ] as string[];
    const existing = links.get(canonicalTrackId);

    if (existing) {
      existing.sources.push(source);
      existing.trackIds = [...new Set([...existing.trackIds, ...trackIds])];
      existing.manual ||= source.kind === "manual";
      existing.automatic ||= source.kind === "automatic";
      continue;
    }

    links.set(canonicalTrackId, {
      canonicalTrackId,
      title,
      artist,
      label: artist ? `${artist} - ${title}` : title,
      trackIds: [...new Set(trackIds)],
      sources: [source],
      manual: source.kind === "manual",
      automatic: source.kind === "automatic",
    });
  }

  const result = [...links.values()]
    .map((link) => ({
      ...link,
      sources: link.sources.sort((left, right) =>
        left.id.localeCompare(right.id),
      ),
    }))
    .sort((left, right) => left.label.localeCompare(right.label));
  return result.length ? result : undefined;
}

export function trackLinkSourceKind(
  source: string,
): LibraryTrackLinkSourceKind {
  if (source === "bundle" || source.startsWith("bundle:")) return "bundle";
  if (source === "manual" || source.endsWith(":manual")) return "manual";
  return "automatic";
}

export function mergedLibraryTrackIds(
  rawTrackIds: string | null,
): string[] | undefined {
  const unique = [...new Set(parseTrackIds(rawTrackIds))].slice(0, 20);

  return unique.length ? unique : undefined;
}

export function mergedLibraryTrackLabels(
  rawTrackContexts: string | null,
): string[] | undefined {
  const unique = [...new Set(parseTrackContextLabels(rawTrackContexts))].slice(
    0,
    8,
  );

  return unique.length ? unique : undefined;
}

export function tableExists(
  database: DatabaseSync,
  tableName: string,
): boolean {
  const row = database
    .prepare(
      `
      SELECT name
      FROM sqlite_master
      WHERE type = 'table' AND name = ?
      LIMIT 1
      `,
    )
    .get(tableName) as { name?: string } | undefined;

  return row?.name === tableName;
}

function parseTrackContextLabels(rawTrackContexts: string | null): string[] {
  if (!rawTrackContexts) {
    return [];
  }

  return rawTrackContexts.split("\u001f").flatMap((rawContext) => {
    try {
      return collectTrackLabels(JSON.parse(rawContext));
    } catch {
      return [];
    }
  });
}

function parseTrackIds(rawTrackIds: string | null): string[] {
  if (!rawTrackIds) {
    return [];
  }

  return rawTrackIds
    .split(",")
    .map((trackId) => trackId.trim())
    .filter((trackId) => /^[a-zA-Z0-9:_-]{2,160}$/u.test(trackId));
}

function cleanTrackId(value: unknown): string {
  const id = typeof value === "string" ? value.trim() : "";
  return /^[a-zA-Z0-9:_-]{2,160}$/u.test(id) ? id : "";
}

function cleanSourceId(value: unknown): string {
  const source = typeof value === "string" ? value.trim() : "";
  return /^[a-zA-Z0-9:_-]{1,96}$/u.test(source) ? source : "";
}

function cleanText(value: unknown, limit: number): string {
  return typeof value === "string"
    ? Array.from(value)
        .map((character) => {
          const code = character.charCodeAt(0);
          return code < 32 || code === 127 ? " " : character;
        })
        .join("")
        .replace(/\s+/gu, " ")
        .trim()
        .slice(0, limit)
    : "";
}

function cleanScore(value: unknown): number {
  const score = Number(value);
  return Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
