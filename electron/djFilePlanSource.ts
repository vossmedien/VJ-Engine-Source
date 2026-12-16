import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { withDjTrackIdentity } from "./djTrackIdentity";
import { parseSeratoCrate } from "./seratoCrateParser";
import {
  parseDelimitedPlan,
  parseM3uPlan,
  parseRekordboxXml,
} from "./djTrackPlanParsers";
import type {
  DjSourceId,
  PlaybackTrackSource,
  PlaybackTrackSourceStatus,
  TrackTimelineItem,
} from "./trackSourceContracts";
import {
  expandGlob,
  expandHome,
  newestExistingPath,
  safeMtime,
  safeStat,
} from "./sourceFileDiscovery";

type SourceConfig = {
  id: DjSourceId;
  name: string;
  applicationPaths: string[];
  dataCandidates: string[];
  format:
    "delimited" | "m3u" | "rekordbox-xml" | "serato" | "sqlite" | "unreadable";
  setupHint: string;
};

type CachedPlan = {
  key: string;
  tracks: TrackTimelineItem[];
  error?: string;
};
const MAX_TEXT_PLAN_BYTES = 24 * 1024 * 1024;

export class DjFilePlanSource implements PlaybackTrackSource {
  readonly id: DjSourceId;
  private cache: CachedPlan = { key: "", tracks: [] };

  constructor(private readonly config: SourceConfig) {
    this.id = config.id;
  }

  async status(): Promise<PlaybackTrackSourceStatus> {
    const dataPath = newestExistingPath(this.config.dataCandidates);
    const appAvailable = this.config.applicationPaths.some(fs.existsSync);
    const available = appAvailable || Boolean(dataPath);
    const plan = dataPath ? this.readPlan(dataPath) : { tracks: [] };
    const updatedAt = dataPath ? safeMtime(dataPath)?.toISOString() : undefined;

    return {
      id: this.id,
      name: this.config.name,
      kind: "dj-software",
      available,
      connected: false,
      running: false,
      capabilities: {
        currentTrack: false,
        loadedDecks: false,
        upcomingTracks: this.config.format !== "unreadable",
      },
      confidence: plan.tracks.length ? 0.72 : 0,
      currentTrack: null,
      dataPath,
      error: plan.error,
      health: plan.error
        ? "error"
        : plan.tracks.length
          ? "ready"
          : available
            ? "needs-setup"
            : "offline",
      loadedTracks: [],
      setupHint: this.config.setupHint,
      upcomingTracks: plan.tracks,
      updatedAt,
    };
  }

  private readPlan(dataPath: string): Pick<CachedPlan, "tracks" | "error"> {
    const stat = safeStat(dataPath);
    const key = stat ? `${dataPath}:${stat.size}:${stat.mtimeMs}` : dataPath;
    if (this.cache.key === key) return this.cache;

    try {
      if (
        this.config.format !== "sqlite" &&
        stat &&
        stat.size > MAX_TEXT_PLAN_BYTES
      ) {
        throw new Error("track_plan_file_too_large");
      }
      const tracks =
        this.config.format === "sqlite"
          ? readSqlitePlan(dataPath, this.id)
          : this.config.format === "serato" &&
              path.extname(dataPath).toLowerCase() === ".crate"
            ? parseSeratoCrate(fs.readFileSync(dataPath), dataPath)
            : parseTextPlan(
                fs.readFileSync(dataPath, "utf8"),
                this.id,
                this.config.format,
              );
      this.cache = { key, tracks };
    } catch (cause) {
      this.cache = {
        key,
        tracks: [],
        error: publicError(cause, "track_plan_unreadable"),
      };
    }
    return this.cache;
  }
}

export function createFilePlanSources(): PlaybackTrackSource[] {
  return FILE_SOURCE_CONFIGS.map(
    (config) =>
      new DjFilePlanSource({
        ...config,
        applicationPaths: config.applicationPaths.map(expandHome),
        dataCandidates: config.dataCandidates.flatMap((candidate) =>
          expandGlob(expandHome(candidate)),
        ),
      }),
  );
}

const FILE_SOURCE_CONFIGS: SourceConfig[] = [
  {
    id: "serato",
    name: "Serato DJ Pro",
    applicationPaths: [
      "/Applications/Serato DJ Pro.app",
      "/Applications/Serato DJ Lite.app",
    ],
    dataCandidates: [
      "~/Music/_Serato_/History/*.m3u",
      "~/Music/_Serato_/History/*.csv",
      "~/Music/_Serato_/History/*.txt",
      "~/Music/_Serato_/Subcrates/*.crate",
      "/Volumes/*/_Serato_/Subcrates/*.crate",
    ],
    format: "serato",
    setupHint:
      "Serato-Crate auswählen oder History als CSV/M3U importieren; Dateien bleiben unverändert.",
  },
  {
    id: "rekordbox",
    name: "rekordbox",
    applicationPaths: [
      "/Applications/rekordbox 7/rekordbox.app",
      "/Applications/rekordbox 6/rekordbox.app",
    ],
    dataCandidates: ["~/Documents/rekordbox/*.xml", "~/Music/rekordbox/*.xml"],
    format: "rekordbox-xml",
    setupHint:
      "Eine rekordbox-XML exportieren; Desktop-Daten werden nur als Plan verwendet.",
  },
  {
    id: "engine-dj",
    name: "Engine DJ Desktop",
    applicationPaths: ["/Applications/Engine DJ.app"],
    dataCandidates: [
      "~/Music/Engine Library/Database2/m.db",
      "/Volumes/*/Engine Library/Database2/m.db",
    ],
    format: "sqlite",
    setupHint:
      "Engine-Datenbank oder Playlist bereitstellen. Live-Hardware nutzt StageLinq.",
  },
  {
    id: "mixxx",
    name: "Mixxx",
    applicationPaths: ["/Applications/Mixxx.app"],
    dataCandidates: [
      "~/Library/Application Support/Mixxx/mixxxdb.sqlite",
      "~/Library/Containers/org.mixxx.mixxx/Data/Library/Application Support/Mixxx/mixxxdb.sqlite",
    ],
    format: "sqlite",
    setupHint:
      "Auto-DJ- oder Playlist-Daten werden aus der lokalen Mixxx-Datenbank gelesen.",
  },
];

function parseTextPlan(
  text: string,
  providerId: DjSourceId,
  format: SourceConfig["format"],
): TrackTimelineItem[] {
  if (format === "m3u") return parseM3uPlan(text, providerId);
  if (format === "rekordbox-xml") return parseRekordboxXml(text);
  if (format === "delimited") {
    return text.includes("#EXTM3U")
      ? parseM3uPlan(text, providerId)
      : parseDelimitedPlan(text, providerId);
  }
  if (format === "serato") {
    return text.includes("#EXTM3U")
      ? parseM3uPlan(text, providerId)
      : parseDelimitedPlan(text, providerId);
  }
  return [];
}

function readSqlitePlan(
  filePath: string,
  providerId: DjSourceId,
): TrackTimelineItem[] {
  const sqliteModule = `node:${"sqlite"}`;
  const runtimeRequire = createRequire(__filename);
  const { DatabaseSync } = runtimeRequire(sqliteModule) as {
    DatabaseSync: new (
      fileName: string,
      options?: { readOnly?: boolean },
    ) => ReadonlyDatabase;
  };
  const database = new DatabaseSync(filePath, { readOnly: true });
  try {
    if (providerId === "mixxx") {
      const mixxx = tryMixxxPlan(database, providerId);
      if (mixxx.length) return mixxx;
    }
    if (providerId === "engine-dj") {
      const engineDj = tryEngineDjPlan(database, providerId);
      if (engineDj !== null) return engineDj;
    }
    return genericSqlitePlan(database, providerId);
  } finally {
    database.close();
  }
}

function tryMixxxPlan(
  database: ReadonlyDatabase,
  providerId: DjSourceId,
): TrackTimelineItem[] {
  const queries = [
    `SELECT library.id, library.title, library.artist, library.album, library.genre,
      library.bpm, library.duration, PlaylistTracks.position
     FROM PlaylistTracks
     JOIN library ON library.id = PlaylistTracks.track_id
     JOIN Playlists ON Playlists.id = PlaylistTracks.playlist_id
     ORDER BY CASE WHEN lower(Playlists.name) = 'auto dj' THEN 0 ELSE 1 END,
       Playlists.id DESC, PlaylistTracks.position ASC LIMIT 250`,
    `SELECT tracks.id, tracks.title, tracks.artist, tracks.album, tracks.genre,
      tracks.bpm, tracks.duration, PlaylistTracks.position
     FROM PlaylistTracks JOIN tracks ON tracks.id = PlaylistTracks.track_id
     ORDER BY PlaylistTracks.position ASC LIMIT 250`,
  ];
  for (const query of queries) {
    try {
      return rowsToTracks(database.prepare(query).all(), providerId);
    } catch {
      continue;
    }
  }
  return [];
}

function tryEngineDjPlan(
  database: ReadonlyDatabase,
  providerId: DjSourceId,
): TrackTimelineItem[] | null {
  const tables = new Set(
    database
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((row) =>
        String((row as Record<string, unknown>).name ?? "").toLowerCase(),
      ),
  );
  if (
    !tables.has("track") ||
    (!tables.has("preparelistentity") && !tables.has("playlistentity"))
  ) {
    return null;
  }

  if (tables.has("preparelistentity")) {
    const prepared = database
      .prepare(
        `${engineDjTrackSelect("PreparelistEntity.trackNumber AS position")}
         FROM PreparelistEntity
         JOIN Track ON Track.id = PreparelistEntity.trackId
         ORDER BY PreparelistEntity.trackNumber ASC
         LIMIT 250`,
      )
      .all();
    if (prepared.length) return rowsToTracks(prepared, providerId);
  }

  if (!tables.has("playlist") || !tables.has("playlistentity")) return [];
  const playlistRows = database
    .prepare(
      `${engineDjTrackSelect(
        "PlaylistEntity.id AS entityId, PlaylistEntity.nextEntityId AS nextEntityId",
      )}
       FROM PlaylistEntity
       JOIN Track ON Track.id = PlaylistEntity.trackId
       WHERE PlaylistEntity.listId = (
         SELECT Playlist.id
         FROM Playlist
         JOIN PlaylistEntity AS Candidate
           ON Candidate.listId = Playlist.id
         WHERE COALESCE(Playlist.isPersisted, 1) = 1
         GROUP BY Playlist.id
         ORDER BY COALESCE(Playlist.lastEditTime, 0) DESC, Playlist.id DESC
         LIMIT 1
       )
       LIMIT 1000`,
    )
    .all();
  return rowsToTracks(
    orderEngineDjPlaylistRows(playlistRows),
    providerId,
  ).slice(0, 250);
}

function engineDjTrackSelect(extra: string): string {
  return `SELECT Track.id AS id, Track.title AS title,
    Track.artist AS artist, Track.album AS album, Track.genre AS genre,
    COALESCE(NULLIF(Track.bpmAnalyzed, 0),
      CASE WHEN Track.bpm > 1000 THEN Track.bpm / 100.0 ELSE Track.bpm END) AS bpm,
    Track.length AS duration,
    COALESCE(NULLIF(Track.path, ''), Track.uri) AS location,
    Track.remixer AS remix, ${extra}`;
}

function orderEngineDjPlaylistRows(
  rows: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const byId = new Map(
    rows.map((row) => [String(row.entityId ?? ""), row] as const),
  );
  const referenced = new Set(
    rows
      .map((row) => String(row.nextEntityId ?? ""))
      .filter((id) => id && id !== "0" && byId.has(id)),
  );
  const ordered: Array<Record<string, unknown>> = [];
  const visited = new Set<string>();
  const appendChain = (start: Record<string, unknown>) => {
    let current: Record<string, unknown> | undefined = start;
    while (current) {
      const id = String(current.entityId ?? "");
      if (!id || visited.has(id)) break;
      visited.add(id);
      ordered.push(current);
      current = byId.get(String(current.nextEntityId ?? ""));
    }
  };
  rows
    .filter((row) => !referenced.has(String(row.entityId ?? "")))
    .sort(compareEngineDjEntities)
    .forEach(appendChain);
  rows
    .filter((row) => !visited.has(String(row.entityId ?? "")))
    .sort(compareEngineDjEntities)
    .forEach(appendChain);
  return ordered;
}

function compareEngineDjEntities(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): number {
  return Number(left.entityId ?? 0) - Number(right.entityId ?? 0);
}

function genericSqlitePlan(
  database: ReadonlyDatabase,
  providerId: DjSourceId,
): TrackTimelineItem[] {
  const tableNames = database
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((row) => String((row as Record<string, unknown>).name ?? ""))
    .filter((name) => /^[a-z0-9_ -]+$/iu.test(name));

  for (const table of tableNames) {
    const columns = database
      .prepare(`PRAGMA table_info(${quoteIdentifier(table)})`)
      .all()
      .map((row) => String((row as Record<string, unknown>).name ?? ""));
    const title = findColumn(columns, ["title", "name", "tracktitle"]);
    if (!title) continue;
    const artist = findColumn(columns, ["artist", "artistname"]);
    const album = findColumn(columns, ["album", "albumtitle"]);
    const bpm = findColumn(columns, ["bpm", "tempo", "averagebpm"]);
    const duration = findColumn(columns, ["duration", "length", "totaltime"]);
    const genre = findColumn(columns, ["genre"]);
    const id = findColumn(columns, ["id", "trackid", "uuid"]);
    const isrc = findColumn(columns, ["isrc"]);
    const key = findColumn(columns, ["key", "musicalkey", "tonality"]);
    const location = findColumn(columns, [
      "file",
      "filepath",
      "location",
      "path",
      "uri",
    ]);
    const remix = findColumn(columns, ["mix", "remix", "remixer", "version"]);
    const order = findColumn(columns, [
      "position",
      "sortorder",
      "ordering",
      "createdat",
    ]);
    const select = [
      id,
      title,
      artist,
      album,
      bpm,
      duration,
      genre,
      isrc,
      key,
      location,
      remix,
      order,
    ].filter((value): value is string => Boolean(value));
    try {
      const rows = database
        .prepare(
          `SELECT ${select.map(quoteIdentifier).join(", ")} FROM ${quoteIdentifier(table)}` +
            (order ? ` ORDER BY ${quoteIdentifier(order)}` : "") +
            " LIMIT 250",
        )
        .all();
      const tracks = rowsToTracks(rows, providerId, {
        album,
        artist,
        bpm,
        duration,
        genre,
        id,
        isrc,
        key,
        location,
        remix,
        title,
      });
      if (tracks.length) return tracks;
    } catch {
      continue;
    }
  }
  return [];
}

function rowsToTracks(
  rows: unknown[],
  providerId: DjSourceId,
  columns?: Partial<
    Record<
      | "album"
      | "artist"
      | "bpm"
      | "duration"
      | "genre"
      | "id"
      | "isrc"
      | "key"
      | "location"
      | "remix"
      | "title",
      string
    >
  >,
): TrackTimelineItem[] {
  const tracks: TrackTimelineItem[] = [];
  rows.forEach((value, index) => {
    const row = value as Record<string, unknown>;
    const title = stringCell(row, columns?.title, [
      "title",
      "name",
      "tracktitle",
    ]);
    if (!title) return;
    const artist = stringCell(row, columns?.artist, ["artist", "artistname"]);
    const album = stringCell(row, columns?.album, ["album", "albumtitle"]);
    const bpm = numberCell(row, columns?.bpm, ["bpm", "tempo", "averagebpm"]);
    const duration = numberCell(row, columns?.duration, [
      "duration",
      "length",
      "totaltime",
    ]);
    const genre = stringCell(row, columns?.genre, ["genre"]);
    const isrc = stringCell(row, columns?.isrc, ["isrc"]);
    const musicalKey = stringCell(row, columns?.key, [
      "key",
      "musicalkey",
      "tonality",
    ]);
    const location = stringCell(row, columns?.location, [
      "file",
      "filepath",
      "location",
      "path",
      "uri",
    ]);
    const providerTrackId = stringCell(row, columns?.id, [
      "id",
      "trackid",
      "uuid",
    ]);
    const remix = stringCell(row, columns?.remix, [
      "mix",
      "remix",
      "remixer",
      "version",
    ]);
    const sourceId = providerTrackId || String(index);
    tracks.push(
      withDjTrackIdentity({
        album: album || undefined,
        id: `${providerId}:${sourceId}`,
        artists: artist ? [artist] : [],
        bpm: bpm || undefined,
        durationMs: duration
          ? Math.round(duration > 10_000 ? duration : duration * 1_000)
          : undefined,
        genre: genre || undefined,
        isrc: isrc || undefined,
        musicalKey: musicalKey || undefined,
        providerId,
        providerTrackId: providerTrackId || undefined,
        remix: remix || undefined,
        source: "plan" as const,
        title,
        uri: location || undefined,
      }),
    );
  });
  return tracks;
}

function findColumn(
  columns: string[],
  candidates: string[],
): string | undefined {
  return columns.find((column) =>
    candidates.includes(column.toLowerCase().replace(/[^a-z]/g, "")),
  );
}

function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function stringCell(
  row: Record<string, unknown>,
  explicit: string | undefined,
  aliases: string[],
): string {
  const key =
    explicit ??
    Object.keys(row).find((candidate) =>
      aliases.includes(candidate.toLowerCase().replace(/[^a-z]/g, "")),
    );
  const value = key ? row[key] : undefined;
  return typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";
}

function numberCell(
  row: Record<string, unknown>,
  explicit: string | undefined,
  aliases: string[],
): number {
  const parsed = Number(stringCell(row, explicit, aliases));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function publicError(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

type ReadonlyDatabase = {
  close(): void;
  prepare(sql: string): {
    all(...parameters: unknown[]): Array<Record<string, unknown>>;
  };
};
