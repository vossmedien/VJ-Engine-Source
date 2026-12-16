import type { EventSetSummary, EventSetVersion } from "./eventSetContracts";
import type { DatabaseSync } from "./sqliteDatabase";

type EventSetTrack = EventSetVersion["tracks"][number];

export function saveEventSetSnapshot(
  database: DatabaseSync,
  summary: EventSetSummary,
  version: EventSetVersion,
  etag?: string | null,
): void {
  saveEventSet(database, summary, version);
  saveEventSetVersion(database, version, etag);
  replaceVersionTracks(database, version);
  markPreviousPreparationsStale(database, version);
}

function saveEventSet(
  database: DatabaseSync,
  summary: EventSetSummary,
  version: EventSetVersion,
): void {
  database
    .prepare(
      `INSERT INTO event_sets_local (
        id, title, vj_brief, latest_version_id, latest_version_number, synced_at
      ) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title, vj_brief = excluded.vj_brief,
        latest_version_id = excluded.latest_version_id,
        latest_version_number = excluded.latest_version_number,
        synced_at = CURRENT_TIMESTAMP`,
    )
    .run(
      summary.id,
      summary.title,
      summary.vjBrief,
      version.id,
      version.versionNumber,
    );
}

function saveEventSetVersion(
  database: DatabaseSync,
  version: EventSetVersion,
  etag?: string | null,
): void {
  database
    .prepare(
      `INSERT INTO event_set_versions_local (
        id, event_set_id, version_number, content_hash, source_type,
        source_ref_id, vj_brief, track_count, published_at, etag, synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        content_hash = excluded.content_hash,
        etag = coalesce(excluded.etag, event_set_versions_local.etag),
        synced_at = CURRENT_TIMESTAMP`,
    )
    .run(
      version.id,
      version.eventSetId,
      version.versionNumber,
      version.contentHash,
      version.sourceType,
      version.sourceRefId,
      version.vjBrief,
      version.trackCount,
      version.publishedAt,
      etag ?? null,
    );
}

function replaceVersionTracks(
  database: DatabaseSync,
  version: EventSetVersion,
): void {
  database
    .prepare("DELETE FROM event_set_tracks_local WHERE version_id = ?")
    .run(version.id);
  for (const track of version.tracks) saveTrack(database, version.id, track);
}

function saveTrack(
  database: DatabaseSync,
  versionId: string,
  track: EventSetTrack,
): void {
  saveCanonicalTrack(database, track);
  saveIdentifiers(database, track);
  database
    .prepare(
      `INSERT INTO event_set_tracks_local (
        id, version_id, canonical_track_id, position, provider_refs_json
      ) VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      track.id,
      versionId,
      track.canonicalKey,
      track.position,
      JSON.stringify(track.providerRefs),
    );
}

function saveCanonicalTrack(
  database: DatabaseSync,
  track: EventSetTrack,
): void {
  database
    .prepare(
      `INSERT INTO canonical_tracks (
        id, canonical_key, recording_mbid, isrcs_json, title, artist,
        album, duration_ms, original_year, metadata_provenance_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(canonical_key) DO UPDATE SET
        recording_mbid = coalesce(excluded.recording_mbid, recording_mbid),
        isrcs_json = excluded.isrcs_json, title = excluded.title,
        artist = excluded.artist, album = excluded.album,
        duration_ms = excluded.duration_ms, original_year = excluded.original_year,
        metadata_provenance_json = excluded.metadata_provenance_json,
        updated_at = CURRENT_TIMESTAMP`,
    )
    .run(
      track.canonicalKey,
      track.canonicalKey,
      track.recordingMbid,
      JSON.stringify(track.isrcs),
      track.trackName,
      track.artistName,
      track.albumName,
      track.durationMs,
      track.originalYear,
      JSON.stringify(track.metadataProvenance),
    );
}

function saveIdentifiers(database: DatabaseSync, track: EventSetTrack): void {
  const insert = database.prepare(
    `INSERT INTO track_identifiers (
      canonical_track_id, provider, identifier_type, value
    ) VALUES (?, ?, ?, ?)
    ON CONFLICT(provider, identifier_type, value) DO UPDATE SET
      canonical_track_id = excluded.canonical_track_id`,
  );
  for (const identifier of trackIdentifiers(track)) {
    insert.run(track.canonicalKey, ...identifier);
  }
}

function trackIdentifiers(track: EventSetTrack): Array<readonly string[]> {
  return [
    ...(track.recordingMbid
      ? [["musicbrainz", "recording-mbid", track.recordingMbid] as const]
      : []),
    ...track.isrcs.map((isrc) => ["isrc", "isrc", isrc] as const),
    ...Object.entries(track.providerRefs).flatMap(([provider, reference]) =>
      reference
        ? [
            [provider, "id", reference.id] as const,
            [provider, "uri", reference.uri] as const,
          ]
        : [],
    ),
  ];
}

function markPreviousPreparationsStale(
  database: DatabaseSync,
  version: EventSetVersion,
): void {
  database
    .prepare(
      `UPDATE event_set_preparation_jobs
       SET status = 'stale', updated_at = CURRENT_TIMESTAMP
       WHERE event_set_id = ? AND version_id <> ?
         AND status IN ('not_started', 'running', 'partial', 'ready')`,
    )
    .run(version.eventSetId, version.id);
}
