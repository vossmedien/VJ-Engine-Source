import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  LibraryTrackChoice,
  LibraryTrackChoiceCatalog,
  LibraryTrackChoiceOrigin,
} from "./libraryTrackLinkTypes";
import type {
  TrackSourcesStatus,
  TrackTimelineItem,
} from "./trackSourceContracts";
import { DatabaseSync } from "./sqliteDatabase";
import { tableExists } from "./libraryTrackLinks";

export type LibraryTrackCatalogOptions = {
  runtimeRoot: string;
  trackSources?: TrackSourcesStatus | null;
};

type CanonicalRow = {
  id: string;
  title: string;
  artist: string;
  track_ids: string | null;
  active_event_set: number;
};

type Candidate = {
  canonicalKey?: string;
  id: string;
  title: string;
  artist: string;
  identifiers: Array<{
    type: "file-fingerprint" | "isrc" | "provider-id" | "track-id";
    value: string;
  }>;
  trackIds: string[];
  origin: LibraryTrackChoiceOrigin;
  isCurrent: boolean;
  provider: string;
};

const maxCatalogChoices = 2_500;

export function buildLibraryTrackChoiceCatalog(
  options: LibraryTrackCatalogOptions,
): LibraryTrackChoiceCatalog {
  const databasePath = path.join(
    path.resolve(options.runtimeRoot),
    "library.sqlite3",
  );
  const choices = new Map<string, LibraryTrackChoice>();

  if (!fs.existsSync(databasePath)) {
    return { generatedAt: new Date().toISOString(), choices: [] };
  }

  const database = new DatabaseSync(databasePath);
  try {
    database.exec("PRAGMA busy_timeout = 30000");
    if (!hasTrackSchema(database)) {
      return { generatedAt: new Date().toISOString(), choices: [] };
    }

    for (const candidate of statusCandidates(options.trackSources)) {
      const canonicalTrackId = resolveOrCreateCanonicalTrack(
        database,
        candidate,
      );
      mergeChoice(choices, {
        canonicalTrackId,
        title: candidate.title,
        artist: candidate.artist,
        label: trackLabel(candidate.title, candidate.artist),
        trackIds: [...new Set([canonicalTrackId, ...candidate.trackIds])],
        origins: [candidate.origin],
        isCurrent: candidate.isCurrent,
      });
    }

    for (const row of readCanonicalRows(database)) {
      const origin: LibraryTrackChoiceOrigin = row.active_event_set
        ? "event-set"
        : "catalog";
      mergeChoice(choices, {
        canonicalTrackId: row.id,
        title: row.title,
        artist: row.artist,
        label: trackLabel(row.title, row.artist),
        trackIds: [row.id, ...splitTrackIds(row.track_ids)],
        origins: [origin],
        isCurrent: false,
      });
    }
  } finally {
    database.close();
  }

  return {
    generatedAt: new Date().toISOString(),
    choices: [...choices.values()]
      .map((choice) => ({
        ...choice,
        trackIds: [...new Set(choice.trackIds)].slice(0, 30),
        origins: [...new Set(choice.origins)],
      }))
      .sort(compareChoices)
      .slice(0, maxCatalogChoices),
  };
}

function readCanonicalRows(database: DatabaseSync): CanonicalRow[] {
  const activeExpression =
    tableExists(database, "event_set_tracks_local") &&
    tableExists(database, "event_set_runtime_state")
      ? `EXISTS(
        SELECT 1
        FROM event_set_tracks_local AS event_tracks
        JOIN event_set_runtime_state AS runtime
          ON runtime.active_version_id = event_tracks.version_id
        WHERE event_tracks.canonical_track_id = canonical.id
      )`
      : "0";

  return database
    .prepare(
      `
      SELECT
        canonical.id,
        canonical.title,
        canonical.artist,
        GROUP_CONCAT(DISTINCT identifiers.value) AS track_ids,
        ${activeExpression} AS active_event_set
      FROM canonical_tracks AS canonical
      LEFT JOIN track_identifiers AS identifiers
        ON identifiers.canonical_track_id = canonical.id
       AND identifiers.identifier_type IN (
         'id', 'track-id', 'provider-id', 'isrc', 'file-fingerprint'
       )
      GROUP BY canonical.id
      ORDER BY active_event_set DESC, canonical.updated_at DESC,
        canonical.artist COLLATE NOCASE, canonical.title COLLATE NOCASE
      LIMIT ?
      `,
    )
    .all(maxCatalogChoices) as CanonicalRow[];
}

function statusCandidates(
  status: TrackSourcesStatus | null | undefined,
): Candidate[] {
  if (!status) return [];

  const authoritative = status.playbackSources?.find(
    (source) => source.authoritative,
  );
  const directCurrent = authoritative?.currentTrack ?? null;
  const current = authoritative
    ? authoritative.currentTrack
    : status.curatorLive.currentTrack;
  const tracks: Array<{
    track: TrackTimelineItem | null | undefined;
    origin: LibraryTrackChoiceOrigin;
    current: boolean;
  }> = [
    { track: current, origin: "current", current: true },
    ...(authoritative
      ? [
          ...(authoritative.loadedTracks ?? []).filter(
            (track) => track.id !== directCurrent?.id,
          ),
          ...authoritative.upcomingTracks,
        ].map((track) => ({
          track,
          origin: "dj-source" as const,
          current: false,
        }))
      : []),
    ...status.curatorLive.upcomingTracks.map((track) => ({
      track,
      origin:
        track.providerId === "spotify"
          ? ("spotify" as const)
          : ("playlist-curator" as const),
      current: false,
    })),
    ...status.manualSetlist.tracks.map((track) => ({
      track,
      origin:
        track.providerId === "spotify"
          ? ("spotify" as const)
          : ("manual-setlist" as const),
      current: !current && status.manualSetlist.activeTrack?.id === track.id,
    })),
    {
      track: status.shazamkitRecognizedTrack,
      origin: "shazamkit",
      current: !current && Boolean(status.shazamkitRecognizedTrack),
    },
  ];

  return tracks.flatMap(({ track, origin, current: isCurrent }) => {
    if (!track) return [];
    const title = cleanText(track.title, 300);
    const artist = cleanText(track.artists.join(", "), 300);
    const trackIds = [
      track.id,
      track.canonicalKey,
      track.isrc ? `isrc:${track.isrc}` : undefined,
      track.providerTrackId
        ? `provider:${track.providerId}:${track.providerTrackId}`
        : undefined,
      track.localFileFingerprint
        ? `file:${track.localFileFingerprint}`
        : undefined,
    ]
      .map(cleanTrackId)
      .filter((value): value is string => Boolean(value));
    if (!title || !trackIds.length) return [];

    const identifiers: Candidate["identifiers"] = [];
    const addIdentifier = (
      type: Candidate["identifiers"][number]["type"],
      value: unknown,
    ) => {
      const cleaned = cleanTrackId(value);
      if (cleaned) identifiers.push({ type, value: cleaned });
    };
    addIdentifier("track-id", track.id);
    addIdentifier("provider-id", track.providerTrackId);
    addIdentifier("isrc", track.isrc);
    addIdentifier("file-fingerprint", track.localFileFingerprint);

    return [
      {
        canonicalKey: cleanTrackId(track.canonicalKey) ?? undefined,
        id: track.id,
        title,
        artist,
        identifiers,
        trackIds,
        origin,
        isCurrent,
        provider: track.providerId,
      },
    ];
  });
}

function resolveOrCreateCanonicalTrack(
  database: DatabaseSync,
  candidate: Candidate,
): string {
  const lookupValues = [
    ...new Set([
      ...candidate.trackIds,
      ...candidate.identifiers.map((item) => item.value),
    ]),
  ];
  const placeholders = lookupValues.map(() => "?").join(", ");
  const canonicalKeys = candidate.canonicalKey
    ? [candidate.canonicalKey]
    : lookupValues;
  const canonicalPlaceholders = canonicalKeys.map(() => "?").join(", ");
  const direct = database
    .prepare(
      `
      SELECT id
      FROM canonical_tracks
      WHERE id IN (${placeholders})
        OR canonical_key IN (${canonicalPlaceholders})
      LIMIT 1
      `,
    )
    .get(...lookupValues, ...canonicalKeys) as { id?: string } | undefined;
  if (direct?.id) return direct.id;

  const identifier = database
    .prepare(
      `
      SELECT canonical_track_id AS id
      FROM track_identifiers
      WHERE value IN (${placeholders})
      LIMIT 1
      `,
    )
    .get(...lookupValues) as { id?: string } | undefined;
  if (identifier?.id) return identifier.id;

  if (tableExists(database, "event_set_tracks_local")) {
    const eventTrack = database
      .prepare(
        `
        SELECT canonical_track_id AS id
        FROM event_set_tracks_local
        WHERE id IN (${placeholders})
        LIMIT 1
        `,
      )
      .get(...lookupValues) as { id?: string } | undefined;
    if (eventTrack?.id) return eventTrack.id;
  }

  const canonicalKey =
    candidate.canonicalKey ??
    normalizedTrackKey(candidate.title, candidate.artist);
  const byKey = database
    .prepare("SELECT id FROM canonical_tracks WHERE canonical_key = ? LIMIT 1")
    .get(canonicalKey) as { id?: string } | undefined;
  const canonicalTrackId = byKey?.id ?? deterministicId("known", canonicalKey);

  database
    .prepare(
      `
      INSERT INTO canonical_tracks (id, canonical_key, title, artist, updated_at)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        artist = excluded.artist,
        updated_at = CURRENT_TIMESTAMP
      `,
    )
    .run(canonicalTrackId, canonicalKey, candidate.title, candidate.artist);
  for (const identifier of candidate.identifiers) {
    database
      .prepare(
        `
        INSERT OR IGNORE INTO track_identifiers (
          canonical_track_id, provider, identifier_type, value
        ) VALUES (?, ?, ?, ?)
        `,
      )
      .run(
        canonicalTrackId,
        cleanProvider(candidate.provider),
        identifier.type,
        identifier.value,
      );
  }
  return canonicalTrackId;
}

function mergeChoice(
  choices: Map<string, LibraryTrackChoice>,
  choice: LibraryTrackChoice,
): void {
  const existing = choices.get(choice.canonicalTrackId);
  if (!existing) {
    choices.set(choice.canonicalTrackId, choice);
    return;
  }
  existing.trackIds.push(...choice.trackIds);
  existing.origins.push(...choice.origins);
  existing.isCurrent ||= choice.isCurrent;
  if (choice.isCurrent) {
    existing.title = choice.title;
    existing.artist = choice.artist;
    existing.label = choice.label;
  }
}

function compareChoices(left: LibraryTrackChoice, right: LibraryTrackChoice) {
  if (left.isCurrent !== right.isCurrent) return left.isCurrent ? -1 : 1;
  const leftEvent = left.origins.includes("event-set");
  const rightEvent = right.origins.includes("event-set");
  if (leftEvent !== rightEvent) return leftEvent ? -1 : 1;
  return left.label.localeCompare(right.label, undefined, {
    sensitivity: "base",
  });
}

function hasTrackSchema(database: DatabaseSync): boolean {
  return (
    tableExists(database, "canonical_tracks") &&
    tableExists(database, "track_identifiers")
  );
}

function normalizedTrackKey(title: string, artist: string): string {
  const normalized = `${artist}:${title}`
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 150);
  return `known:${normalized || deterministicId("track", `${artist}:${title}`)}`;
}

function deterministicId(prefix: string, value: string): string {
  return `${prefix}:${crypto.createHash("sha256").update(value).digest("hex").slice(0, 32)}`;
}

function trackLabel(title: string, artist: string): string {
  return artist ? `${artist} - ${title}` : title;
}

function splitTrackIds(value: string | null): string[] {
  return (value ?? "")
    .split(",")
    .map(cleanTrackId)
    .filter((item): item is string => Boolean(item));
}

function cleanTrackId(value: unknown): string | null {
  const id = typeof value === "string" ? value.trim() : "";
  return /^[a-zA-Z0-9:_-]{2,160}$/u.test(id) ? id : null;
}

function cleanProvider(value: string): string {
  return value.replace(/[^a-zA-Z0-9:_-]+/gu, "-").slice(0, 80) || "known";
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
