import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { DatabaseSync } from "./sqliteDatabase";
import type {
  TrackPregenerationRunRequest,
  TrackPregenerationRunStatus,
} from "./trackPregenerationQueue";

export interface PersistedTrackPregenerationRun {
  run: TrackPregenerationRunStatus;
  request: TrackPregenerationRunRequest;
  runKey: string;
}

export interface TrackPregenerationPersistence {
  list(): PersistedTrackPregenerationRun[];
  save(entry: PersistedTrackPregenerationRun): void;
}

type TrackPregenerationStoreOptions = {
  busyTimeoutMs?: number;
  retryDelayMs?: number;
};

const presetSchema = z.enum([
  "open",
  "party",
  "techno",
  "crowd",
  "laser",
  "dancer",
  "retro",
  "club",
  "rap",
  "yoga",
  "ambient",
  "nature",
  "dinner",
]);

const requestSchema = z
  .object({
    maxTracks: z.number().optional(),
    includeDiscovery: z.boolean().optional(),
    includeAi: z.boolean().optional(),
    useWebMetadata: z.boolean().optional(),
    discoveryProviders: z.array(z.string()).optional(),
    discoveryTargetCount: z.number().optional(),
    discoveryMaxDownloads: z.number().optional(),
    discoveryPerQueryLimit: z.number().optional(),
    discoveryMinDurationSeconds: z.number().optional(),
    discoveryMaxDurationSeconds: z.number().optional(),
    discoveryMinQualityScore: z.number().optional(),
    discoveryRejectTags: z.array(z.string()).optional(),
    aiPresetIds: z.array(presetSchema).optional(),
    aiSeconds: z.number().optional(),
    mock: z.boolean().optional(),
    confirmedCost: z.boolean().optional(),
    supersedeRunning: z.boolean().optional(),
  })
  .strict();

const trackContextSchema = z
  .object({
    id: z.string(),
    trackId: z.string(),
    providerId: z.enum([
      "playlist-curator",
      "spotify",
      "manual-setlist",
      "shazamkit",
      "traktor",
      "virtualdj",
      "serato",
      "rekordbox",
      "engine-dj",
      "djay",
      "mixxx",
      "ableton-live",
      "alphatheta-link",
      "stagelinq",
      "generic-osc",
    ]),
    source: z.enum([
      "current",
      "queue",
      "setlist",
      "recognized",
      "loaded-deck",
      "history",
      "plan",
    ]),
    position: z.number(),
    title: z.string(),
    artist: z.string(),
    album: z.string().optional(),
    genre: z.string().optional(),
    bpm: z.number().optional(),
    durationMs: z.number().optional(),
    progressMs: z.number().optional(),
    isPlaying: z.boolean().optional(),
    contextSource: z.enum([
      "manual-summary",
      "lyrics-summary",
      "web-summary",
      "metadata",
      "live",
    ]),
    contextSummary: z.string(),
    lyricsSummary: z.string(),
    lyricsProvider: z.literal("lrclib").optional(),
    searchTerm: z.string(),
    summary: z.string(),
  })
  .strict();

const childStatusSchema = z.enum([
  "queued",
  "running",
  "completed",
  "error",
  "cancelled",
]);

const taskSchema = z
  .object({
    id: z.string(),
    trackContext: trackContextSchema,
    curatorAssetIds: z.array(z.string()).optional(),
    eventAssetIds: z.array(z.string()).optional(),
    curatorRunId: z.string().optional(),
    curatorSummary: z.unknown().optional(),
    curatorStatus: childStatusSchema.optional(),
    eventJobIds: z.array(z.string()).optional(),
    eventRunId: z.string().optional(),
    eventStatus: childStatusSchema.optional(),
  })
  .strict();

const runSchema = z
  .object({
    id: z.string(),
    status: z.enum(["running", "completed", "error", "cancelled"]),
    createdAt: z.string(),
    completedAt: z.string().optional(),
    tasks: z.array(taskSchema),
    error: z.string().optional(),
  })
  .strict();

const persistedEntrySchema = z
  .object({
    run: runSchema,
    request: requestSchema,
    runKey: z.string(),
  })
  .strict();

export class SqliteTrackPregenerationStore implements TrackPregenerationPersistence {
  private readonly busyTimeoutMs: number;
  private readonly databasePath: string;
  private readonly pending = new Map<string, PersistedTrackPregenerationRun>();
  private readonly pendingPath: string;
  private readonly retryDelayMs: number;
  private readonly retryTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();

  constructor(
    runtimeRoot: string,
    options: TrackPregenerationStoreOptions = {},
  ) {
    this.databasePath = path.join(path.resolve(runtimeRoot), "library.sqlite3");
    this.pendingPath = path.join(
      path.resolve(runtimeRoot),
      "track-pregeneration-pending.json",
    );
    this.busyTimeoutMs = Math.max(1, options.busyTimeoutMs ?? 250);
    this.retryDelayMs = Math.max(1, options.retryDelayMs ?? 500);
    fs.mkdirSync(path.dirname(this.databasePath), { recursive: true });
    this.restorePendingFile();
    const database = this.open();
    try {
      database.exec(`
        CREATE TABLE IF NOT EXISTS track_pregeneration_jobs (
          id TEXT PRIMARY KEY,
          status TEXT NOT NULL,
          run_key TEXT NOT NULL DEFAULT '',
          request_json TEXT NOT NULL,
          run_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_track_pregeneration_jobs_status
          ON track_pregeneration_jobs(status, updated_at);
      `);
    } finally {
      database.close();
    }
    for (const id of this.pending.keys()) this.flushPending(id);
  }

  list(): PersistedTrackPregenerationRun[] {
    const database = this.open();
    try {
      const rows = database
        .prepare(
          `
        SELECT id, run_key, request_json, run_json, created_at
        FROM track_pregeneration_jobs
        ORDER BY created_at DESC LIMIT 200
      `,
        )
        .all() as Array<Record<string, unknown>>;
      const entries = new Map(
        rows.map(parseRow).map((entry) => [entry.run.id, entry]),
      );
      for (const entry of this.pending.values())
        entries.set(entry.run.id, entry);
      return [...entries.values()].sort((left, right) =>
        right.run.createdAt.localeCompare(left.run.createdAt),
      );
    } finally {
      database.close();
    }
  }

  save(entry: PersistedTrackPregenerationRun): void {
    const parsed = persistedEntrySchema.parse(entry);
    if (this.pending.has(parsed.run.id)) {
      this.pending.set(parsed.run.id, parsed);
      this.writePendingFile();
    }
    this.writeOrDefer(parsed);
  }

  private writeOrDefer(entry: PersistedTrackPregenerationRun): void {
    try {
      this.write(entry);
      this.pending.delete(entry.run.id);
      this.clearRetry(entry.run.id);
      this.writePendingFile();
    } catch (error) {
      if (!isDatabaseContention(error)) throw error;
      this.pending.set(entry.run.id, entry);
      this.writePendingFile();
      this.scheduleRetry(entry.run.id);
    }
  }

  private write(entry: PersistedTrackPregenerationRun): void {
    const database = this.open();
    try {
      database
        .prepare(
          `
        INSERT INTO track_pregeneration_jobs (
          id, status, run_key, request_json, run_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          run_key = excluded.run_key,
          request_json = excluded.request_json,
          run_json = excluded.run_json,
          updated_at = CURRENT_TIMESTAMP
      `,
        )
        .run(
          entry.run.id,
          entry.run.status,
          entry.runKey,
          JSON.stringify(entry.request),
          JSON.stringify(entry.run),
          entry.run.createdAt,
        );
    } finally {
      database.close();
    }
  }

  private flushPending(id: string): void {
    const entry = this.pending.get(id);
    if (entry) this.writeOrDefer(entry);
  }

  private scheduleRetry(id: string): void {
    if (this.retryTimers.has(id)) return;
    const timer = setTimeout(() => {
      this.retryTimers.delete(id);
      this.flushPending(id);
    }, this.retryDelayMs);
    if (typeof timer === "object" && "unref" in timer) timer.unref();
    this.retryTimers.set(id, timer);
  }

  private clearRetry(id: string): void {
    const timer = this.retryTimers.get(id);
    if (timer) clearTimeout(timer);
    this.retryTimers.delete(id);
  }

  private restorePendingFile(): void {
    try {
      const entries = z
        .array(persistedEntrySchema)
        .parse(JSON.parse(fs.readFileSync(this.pendingPath, "utf8")));
      for (const entry of entries) this.pending.set(entry.run.id, entry);
    } catch {
      return;
    }
  }

  private writePendingFile(): void {
    if (!this.pending.size) {
      fs.rmSync(this.pendingPath, { force: true });
      return;
    }
    const temporaryPath = `${this.pendingPath}.${process.pid}.tmp`;
    fs.writeFileSync(
      temporaryPath,
      JSON.stringify([...this.pending.values()]),
      {
        mode: 0o600,
      },
    );
    fs.renameSync(temporaryPath, this.pendingPath);
  }

  private open(): DatabaseSync {
    const database = new DatabaseSync(this.databasePath);
    database.exec(
      `PRAGMA busy_timeout = ${this.busyTimeoutMs}; PRAGMA foreign_keys = ON;`,
    );
    return database;
  }
}

function isDatabaseContention(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /database (?:is )?(?:locked|busy)|SQLITE_(?:BUSY|LOCKED)/iu.test(
    message,
  );
}

function parseRow(
  row: Record<string, unknown>,
): PersistedTrackPregenerationRun {
  try {
    return {
      run: runSchema.parse(JSON.parse(String(row.run_json))),
      request: requestSchema.parse(JSON.parse(String(row.request_json))),
      runKey: String(row.run_key ?? ""),
    };
  } catch {
    const id = String(row.id);
    return {
      request: {},
      runKey: "",
      run: {
        id,
        status: "error",
        createdAt: String(row.created_at),
        completedAt: new Date().toISOString(),
        tasks: [],
        error: "Persistent track preparation data is invalid.",
      },
    };
  }
}
