import crypto from "node:crypto";
import { DatabaseSync } from "./sqliteDatabase";
import type { EventSetPreparationStatus } from "./eventSetContracts";
import type {
  EventSetPreparationConfig,
  EventSetPreparationJob,
  EventSetPreparationTask,
  PreparationTaskStatus,
} from "./eventSetDomain";
import {
  fillPreparationPool,
  maintainEventSetPreparationAssets,
  preparationCounts,
  preparationLinkStats,
} from "./eventSetPreparationAssets";
import {
  finalPreparationStatus,
  isPreparationJob,
  normalizePreparationConfig,
  nullableString,
  parsePreparationConfig,
  preparationTaskFromRow,
  rollbackPreparationTransaction,
} from "./eventSetPreparationModels";
import {
  refreshedTaskStatus,
  revalidateReadyPreparation,
} from "./eventSetPreparationReadiness";
import {
  attachPreparationPoolRun,
  claimPreparationPool,
  finishPreparationPoolAttempt,
} from "./eventSetPreparationPool";
import {
  finishPreparationTask,
  MAX_PREPARATION_ATTEMPTS,
  recoverPreparationTasks,
} from "./eventSetPreparationMutations";

type RunKind = "discovery" | "ai";

export class EventSetPreparationStore {
  constructor(private readonly databasePath: string) {}

  create(input: {
    eventSetId: string;
    versionId: string;
    config?: Partial<EventSetPreparationConfig>;
  }): EventSetPreparationJob {
    const database = this.open();
    try {
      database.exec("BEGIN IMMEDIATE");
      const tracks = this.versionTracks(database, input);
      if (!tracks.length) throw new Error("event_set_version_not_cached");
      const config = normalizePreparationConfig(input.config);
      maintainEventSetPreparationAssets(database, input.versionId);
      const jobId = `eventprep_${crypto.randomUUID().replaceAll("-", "")}`;
      const revisionRow = database
        .prepare(
          `
          SELECT coalesce(max(revision), 0) + 1 AS revision
          FROM event_set_preparation_jobs WHERE event_set_id = ?
        `,
        )
        .get(input.eventSetId) as { revision: number };
      database
        .prepare(
          `
        UPDATE event_set_preparation_jobs SET status = 'stale',
          updated_at = CURRENT_TIMESTAMP, completed_at = CURRENT_TIMESTAMP
        WHERE event_set_id = ? AND status IN ('running', 'partial')
      `,
        )
        .run(input.eventSetId);
      database
        .prepare(
          `
        INSERT INTO event_set_preparation_jobs (
          id, event_set_id, version_id, status, revision, config_json
        ) VALUES (?, ?, ?, 'running', ?, ?)
      `,
        )
        .run(
          jobId,
          input.eventSetId,
          input.versionId,
          revisionRow.revision,
          JSON.stringify(config),
        );
      const insert = database.prepare(`
        INSERT INTO event_set_preparation_tasks (
          id, job_id, event_set_track_id, status, linked_visual_count,
          target_visual_count, source_kinds_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const track of tracks) {
        const linked = preparationLinkStats(
          database,
          String(track.canonical_track_id),
        );
        insert.run(
          `eventtask_${crypto.randomUUID().replaceAll("-", "")}`,
          jobId,
          String(track.id),
          linked.count >= config.targetPerTrack ? "ready" : "queued",
          linked.count,
          config.targetPerTrack,
          JSON.stringify(linked.sources),
        );
      }
      fillPreparationPool(database, input.versionId, config.poolTarget);
      database.exec("COMMIT");
      return this.require(jobId);
    } catch (error) {
      rollbackPreparationTransaction(database);
      throw error;
    } finally {
      database.close();
    }
  }

  get(jobId: string): EventSetPreparationJob | null {
    const database = this.open();
    try {
      return this.readJob(database, jobId);
    } finally {
      database.close();
    }
  }

  list(limit = 30): EventSetPreparationJob[] {
    const database = this.open();
    try {
      const ids = database
        .prepare(
          `
        SELECT id FROM event_set_preparation_jobs
        ORDER BY created_at DESC LIMIT ?
      `,
        )
        .all(Math.max(1, Math.min(100, Math.floor(limit)))) as Array<{
        id: string;
      }>;
      return ids
        .map(({ id }) => this.readJob(database, id))
        .filter(isPreparationJob);
    } finally {
      database.close();
    }
  }

  refresh(jobId: string): EventSetPreparationJob | null {
    const database = this.open();
    try {
      this.refreshTaskCounts(database, jobId);
      return this.readJob(database, jobId);
    } finally {
      database.close();
    }
  }

  recoverInterrupted(): string[] {
    const database = this.open();
    try {
      database.exec("BEGIN IMMEDIATE");
      const jobIds = recoverPreparationTasks(database);
      database.exec("COMMIT");
      return jobIds;
    } catch (error) {
      rollbackPreparationTransaction(database);
      throw error;
    } finally {
      database.close();
    }
  }

  claimNext(
    jobId: string,
    maxAttempts = MAX_PREPARATION_ATTEMPTS,
  ): EventSetPreparationTask | null {
    const database = this.open();
    try {
      database.exec("BEGIN IMMEDIATE");
      const job = database
        .prepare(
          `
        SELECT cancel_requested FROM event_set_preparation_jobs
        WHERE id = ? AND status = 'running'
      `,
        )
        .get(jobId) as { cancel_requested: number } | undefined;
      if (!job || job.cancel_requested) {
        database.exec("COMMIT");
        return null;
      }
      this.refreshTaskCounts(database, jobId);
      const row = database
        .prepare(
          `
        SELECT id FROM event_set_preparation_tasks
        WHERE job_id = ? AND status = 'queued' AND attempts < ?
        ORDER BY attempts ASC, rowid ASC LIMIT 1
      `,
        )
        .get(jobId, maxAttempts) as { id: string } | undefined;
      if (!row) {
        database.exec("COMMIT");
        return null;
      }
      database
        .prepare(
          `
        UPDATE event_set_preparation_tasks SET status = 'running',
          attempts = attempts + 1, error_code = NULL,
          updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `,
        )
        .run(row.id);
      database.exec("COMMIT");
      return this.requireTask(jobId, row.id);
    } catch (error) {
      rollbackPreparationTransaction(database);
      throw error;
    } finally {
      database.close();
    }
  }

  attachRun(taskId: string, kind: RunKind, runId: string): void {
    const column = kind === "discovery" ? "discovery_run_id" : "ai_run_id";
    const database = this.open();
    try {
      database
        .prepare(
          `
        UPDATE event_set_preparation_tasks SET ${column} = ?,
          status = 'running', updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `,
        )
        .run(runId, taskId);
    } finally {
      database.close();
    }
  }

  claimPool(jobId: string): number | null {
    const database = this.open();
    try {
      database.exec("BEGIN IMMEDIATE");
      const attempt = claimPreparationPool(database, jobId);
      database.exec("COMMIT");
      return attempt;
    } catch (error) {
      rollbackPreparationTransaction(database);
      throw error;
    } finally {
      database.close();
    }
  }

  attachPoolRun(jobId: string, runId: string): void {
    const database = this.open();
    try {
      attachPreparationPoolRun(database, jobId, runId);
    } finally {
      database.close();
    }
  }

  finishPoolAttempt(
    jobId: string,
    errorCode: string | null = null,
  ): EventSetPreparationJob {
    const database = this.open();
    try {
      finishPreparationPoolAttempt(database, jobId, errorCode);
    } finally {
      database.close();
    }
    return this.require(jobId);
  }

  finishTask(taskId: string, errorCode: string | null = null): void {
    const database = this.open();
    try {
      finishPreparationTask(database, taskId);
      database
        .prepare(
          `UPDATE event_set_preparation_tasks SET error_code = ? WHERE id = ?`,
        )
        .run(errorCode, taskId);
    } finally {
      database.close();
    }
  }

  markJobError(jobId: string, errorCode: string): void {
    const database = this.open();
    try {
      database
        .prepare(
          `
        UPDATE event_set_preparation_jobs SET error_code = ?,
          revision = revision + 1, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'running'
      `,
        )
        .run(errorCode.slice(0, 80), jobId);
    } finally {
      database.close();
    }
  }

  requestCancel(jobId: string): EventSetPreparationJob | null {
    const database = this.open();
    try {
      database.exec("BEGIN IMMEDIATE");
      database
        .prepare(
          `
        UPDATE event_set_preparation_jobs SET cancel_requested = 1,
          status = 'cancelled', revision = revision + 1,
          completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status IN ('running', 'partial')
      `,
        )
        .run(jobId);
      database
        .prepare(
          `
        UPDATE event_set_preparation_tasks SET status = 'cancelled',
          updated_at = CURRENT_TIMESTAMP
        WHERE job_id = ? AND status IN ('queued', 'running')
      `,
        )
        .run(jobId);
      database.exec("COMMIT");
      return this.readJob(database, jobId);
    } catch (error) {
      rollbackPreparationTransaction(database);
      throw error;
    } finally {
      database.close();
    }
  }

  resume(jobId: string): EventSetPreparationJob {
    const database = this.open();
    try {
      database.exec("BEGIN IMMEDIATE");
      database
        .prepare(
          `
        UPDATE event_set_preparation_jobs SET status = 'running',
          cancel_requested = 0, error_code = NULL, completed_at = NULL,
          pool_attempts = 0, pool_run_id = NULL, pool_error_code = NULL,
          revision = revision + 1, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status IN ('partial', 'error', 'cancelled')
      `,
        )
        .run(jobId);
      database
        .prepare(
          `
        UPDATE event_set_preparation_tasks SET status = 'queued',
          discovery_run_id = NULL, ai_run_id = NULL,
          attempts = 0, error_code = NULL,
          updated_at = CURRENT_TIMESTAMP
        WHERE job_id = ? AND linked_visual_count < target_visual_count
      `,
        )
        .run(jobId);
      database.exec("COMMIT");
      return this.require(jobId);
    } catch (error) {
      rollbackPreparationTransaction(database);
      throw error;
    } finally {
      database.close();
    }
  }

  finishJob(jobId: string): EventSetPreparationJob {
    const database = this.open();
    try {
      database.exec("BEGIN IMMEDIATE");
      const row = database
        .prepare(
          `
        SELECT version_id, config_json FROM event_set_preparation_jobs WHERE id = ?
      `,
        )
        .get(jobId) as { version_id: string; config_json: string } | undefined;
      if (!row) throw new Error("event_set_preparation_job_not_found");
      const config = parsePreparationConfig(row.config_json);
      this.refreshTaskCounts(database, jobId);
      fillPreparationPool(database, row.version_id, config.poolTarget);
      const counts = preparationCounts(database, jobId, row.version_id);
      const status = finalPreparationStatus(counts, config);
      database
        .prepare(
          `
        UPDATE event_set_preparation_jobs SET status = ?,
          revision = revision + 1, completed_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `,
        )
        .run(status, jobId);
      database.exec("COMMIT");
      return this.require(jobId);
    } catch (error) {
      rollbackPreparationTransaction(database);
      throw error;
    } finally {
      database.close();
    }
  }

  private require(jobId: string): EventSetPreparationJob {
    const job = this.get(jobId);
    if (!job) throw new Error("event_set_preparation_job_not_found");
    return job;
  }

  private requireTask(jobId: string, taskId: string): EventSetPreparationTask {
    const task = this.get(jobId)?.tasks.find(
      (candidate) => candidate.id === taskId,
    );
    if (!task) throw new Error("event_set_preparation_task_not_found");
    return task;
  }

  private readJob(
    database: DatabaseSync,
    jobId: string,
  ): EventSetPreparationJob | null {
    let row = database
      .prepare(
        `
      SELECT * FROM event_set_preparation_jobs WHERE id = ?
    `,
      )
      .get(jobId) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (row.status === "ready") {
      this.refreshTaskCounts(database, jobId);
      revalidateReadyPreparation(database, jobId, row);
      row = database
        .prepare("SELECT * FROM event_set_preparation_jobs WHERE id = ?")
        .get(jobId) as Record<string, unknown> | undefined;
      if (!row) return null;
    }
    const tasks = database
      .prepare(
        `
      SELECT tasks.*, tracks.canonical_track_id, tracks.position,
        canonical.title, canonical.artist, canonical.metadata_provenance_json,
        versions.vj_brief
      FROM event_set_preparation_tasks AS tasks
      JOIN event_set_tracks_local AS tracks ON tracks.id = tasks.event_set_track_id
      JOIN canonical_tracks AS canonical ON canonical.id = tracks.canonical_track_id
      JOIN event_set_preparation_jobs AS jobs ON jobs.id = tasks.job_id
      JOIN event_set_versions_local AS versions ON versions.id = jobs.version_id
      WHERE tasks.job_id = ? ORDER BY tracks.position ASC
    `,
      )
      .all(jobId) as Array<Record<string, unknown>>;
    const counts = preparationCounts(database, jobId, String(row.version_id));
    const config = parsePreparationConfig(String(row.config_json));
    return {
      id: String(row.id),
      eventSetId: String(row.event_set_id),
      versionId: String(row.version_id),
      status: String(row.status) as EventSetPreparationStatus,
      revision: Number(row.revision),
      config,
      errorCode: nullableString(row.error_code),
      cancelRequested: Boolean(row.cancel_requested),
      ...counts,
      poolAttempts: Number(row.pool_attempts),
      poolRunId: nullableString(row.pool_run_id),
      poolErrorCode: nullableString(row.pool_error_code),
      offlineReady:
        counts.readyTracks === counts.totalTracks &&
        counts.poolReady >= config.poolTarget,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      completedAt: nullableString(row.completed_at),
      tasks: tasks.map(preparationTaskFromRow),
    };
  }

  private versionTracks(
    database: DatabaseSync,
    input: { eventSetId: string; versionId: string },
  ) {
    return database
      .prepare(
        `
      SELECT tracks.id, tracks.canonical_track_id
      FROM event_set_tracks_local AS tracks
      JOIN event_set_versions_local AS versions ON versions.id = tracks.version_id
      WHERE versions.id = ? AND versions.event_set_id = ? ORDER BY tracks.position
    `,
      )
      .all(input.versionId, input.eventSetId) as Array<Record<string, unknown>>;
  }

  private refreshTaskCounts(database: DatabaseSync, jobId: string): void {
    const rows = database
      .prepare(
        `
      SELECT tasks.id, tasks.status, tasks.target_visual_count,
        tracks.canonical_track_id, jobs.version_id
      FROM event_set_preparation_tasks AS tasks
      JOIN event_set_tracks_local AS tracks ON tracks.id = tasks.event_set_track_id
      JOIN event_set_preparation_jobs AS jobs ON jobs.id = tasks.job_id
      WHERE tasks.job_id = ?
    `,
      )
      .all(jobId) as Array<Record<string, unknown>>;
    if (rows[0])
      maintainEventSetPreparationAssets(
        database,
        String(rows[0].version_id),
        false,
      );
    const update = database.prepare(`
      UPDATE event_set_preparation_tasks SET linked_visual_count = ?,
        source_kinds_json = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `);
    for (const row of rows) {
      const linked = preparationLinkStats(
        database,
        String(row.canonical_track_id),
      );
      const status = refreshedTaskStatus(
        String(row.status) as PreparationTaskStatus,
        linked.count,
        Number(row.target_visual_count),
      );
      update.run(
        linked.count,
        JSON.stringify(linked.sources),
        status,
        String(row.id),
      );
    }
  }
  private open(): DatabaseSync {
    const database = new DatabaseSync(this.databasePath);
    database.exec("PRAGMA busy_timeout = 30000; PRAGMA foreign_keys = ON;");
    return database;
  }
}
