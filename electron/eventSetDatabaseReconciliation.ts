import { DatabaseSync } from "./sqliteDatabase";

export function eventSetIdsMissingFrom(
  database: DatabaseSync,
  publishedIds: string[],
): string[] {
  const published = new Set(publishedIds);
  const rows = database
    .prepare("SELECT id FROM event_sets_local ORDER BY id")
    .all() as Array<{ id: string }>;
  return rows.map((row) => row.id).filter((id) => !published.has(id));
}

export function removeLocalEventSets(
  database: DatabaseSync,
  eventSetIds: string[],
): void {
  if (!eventSetIds.length) return;
  const placeholders = eventSetIds.map(() => "?").join(", ");
  database.exec("BEGIN IMMEDIATE");
  try {
    database
      .prepare(
        `UPDATE event_set_runtime_state
         SET active_event_set_id = NULL, active_version_id = NULL,
             manual_position = 0, mode = 'manual',
             updated_at = CURRENT_TIMESTAMP
         WHERE active_event_set_id IN (${placeholders})`,
      )
      .run(...eventSetIds);
    database
      .prepare(
        `DELETE FROM event_set_preparation_jobs
         WHERE event_set_id IN (${placeholders})`,
      )
      .run(...eventSetIds);
    const hasPoolAssets = database
      .prepare(
        `SELECT 1 FROM event_set_pool_assets WHERE version_id IN (
           SELECT id FROM event_set_versions_local
           WHERE event_set_id IN (${placeholders})
         ) LIMIT 1`,
      )
      .get(...eventSetIds);
    if (hasPoolAssets) {
      database
        .prepare(
          `DELETE FROM event_set_pool_assets WHERE version_id IN (
             SELECT id FROM event_set_versions_local
             WHERE event_set_id IN (${placeholders})
           )`,
        )
        .run(...eventSetIds);
    }
    database
      .prepare(
        `DELETE FROM event_set_tracks_local WHERE version_id IN (
           SELECT id FROM event_set_versions_local
           WHERE event_set_id IN (${placeholders})
         )`,
      )
      .run(...eventSetIds);
    database
      .prepare(
        `DELETE FROM event_set_versions_local
         WHERE event_set_id IN (${placeholders})`,
      )
      .run(...eventSetIds);
    database
      .prepare(`DELETE FROM event_sets_local WHERE id IN (${placeholders})`)
      .run(...eventSetIds);
    database.exec("COMMIT");
  } catch (error) {
    try {
      database.exec("ROLLBACK");
    } catch {
      // The transaction may have failed before BEGIN completed.
    }
    throw error;
  }
}
