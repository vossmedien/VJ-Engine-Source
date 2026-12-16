from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from vj_engine.curator import (
    CuratorConfig,
    CuratorSummary,
    append_fallback_ready_asset,
    candidate_already_downloaded,
    merge_asset_source_metadata,
    reuse_existing_candidate,
)
from vj_engine.database import database_session
from vj_engine.providers import ProviderCandidate


class CuratorTrackLinkTests(unittest.TestCase):
    def test_user_rejected_candidate_overrides_existing_download(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"
            candidate = ProviderCandidate(
                provider_id="youtube",
                external_id="rejectclip1",
                title="Rejected club crowd",
                url="https://www.youtube.com/watch?v=rejectclip1",
            )

            with database_session(database_path) as connection:
                connection.execute(
                    """
                    INSERT INTO assets (
                      id, source_hash, source_path, provider_id, title, status
                    )
                    VALUES (
                      'asset_rejected', 'hash-rejected',
                      '/tmp/rejected.mp4', 'youtube', 'Rejected', 'ready'
                    )
                    """
                )
                connection.execute(
                    """
                    INSERT INTO downloads (
                      id, asset_id, provider_id, source_url, status,
                      metadata_json
                    )
                    VALUES (
                      'dl_rejected', 'asset_rejected', 'youtube',
                      ?, 'ingested', '{}'
                    )
                    """,
                    (candidate.url,),
                )
                connection.execute(
                    """
                    INSERT INTO provider_candidates (
                      id, provider_id, external_id, title, url, status
                    )
                    VALUES (
                      'cand_rejected', 'youtube', 'rejectclip1',
                      'Rejected club crowd', ?, 'user-rejected'
                    )
                    """,
                    (candidate.url,),
                )

                self.assertTrue(candidate_already_downloaded(connection, candidate))
                self.assertIsNone(
                    reuse_existing_candidate(
                        connection,
                        candidate,
                        {
                            "track_links": [
                                {
                                    "canonicalTrackId": "spotify:track:rejected",
                                    "trackIds": ["spotify:track:rejected"],
                                }
                            ]
                        },
                    )
                )

    def test_source_metadata_links_discovered_asset_to_track(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"

            with database_session(database_path) as connection:
                connection.execute(
                    """
                    INSERT INTO assets (
                      id, source_hash, source_path, provider_id, title, status
                    )
                    VALUES (
                      'asset_track_context', 'hash-track-context',
                      '/tmp/track-context.mp4', 'youtube', 'Track Context',
                      'ready'
                    )
                    """
                )
                merge_asset_source_metadata(
                    connection,
                    "asset_track_context",
                    {
                        "track_links": [
                            {
                                "canonicalTrackId": "spotify:track:discovery",
                                "trackIds": ["spotify:track:discovery"],
                                "bpm": 128,
                                "title": "Discovery Track",
                            }
                        ],
                        "track_context": {
                            "bpm": 128,
                            "title": "Discovery Track",
                            "trackId": "spotify:track:discovery",
                        },
                    },
                )
                link = connection.execute(
                    """
                    SELECT asset_id, context_json, source
                    FROM visual_asset_links AS links
                    JOIN track_identifiers AS identifiers
                      ON identifiers.canonical_track_id = links.canonical_track_id
                    WHERE identifiers.value = ?
                    """,
                    ("spotify:track:discovery",),
                ).fetchone()
                row = connection.execute(
                    "SELECT metadata_json FROM assets WHERE id = ?",
                    ("asset_track_context",),
                ).fetchone()

            metadata = json.loads(row["metadata_json"])
            self.assertEqual(link["asset_id"], "asset_track_context")
            self.assertEqual(link["source"], "youtube")
            self.assertEqual(json.loads(link["context_json"])["bpm"], 128)
            self.assertEqual(
                metadata["provider"]["metadata"]["track_links"][0][
                    "canonicalTrackId"
                ],
                "spotify:track:discovery",
            )

    def test_existing_downloaded_candidate_is_reused_for_track_context(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"
            candidate = ProviderCandidate(
                provider_id="youtube",
                external_id="abcdefghijk",
                title="Known club crowd",
                url="https://www.youtube.com/watch?v=abcdefghijk",
            )

            with database_session(database_path) as connection:
                connection.execute(
                    """
                    INSERT INTO assets (
                      id, source_hash, source_path, provider_id, title, status
                    )
                    VALUES (
                      'asset_existing_track', 'hash-existing-track',
                      '/tmp/existing-track.mp4', 'youtube', 'Existing Track',
                      'ready'
                    )
                    """
                )
                connection.execute(
                    """
                    INSERT INTO downloads (
                      id, asset_id, provider_id, source_url, status,
                      metadata_json
                    )
                    VALUES (
                      'dl_existing', 'asset_existing_track', 'youtube',
                      ?, 'ingested', '{}'
                    )
                    """,
                    (candidate.url,),
                )
                reused = reuse_existing_candidate(
                    connection,
                    candidate,
                    {
                        "track_links": [
                            {
                                "canonicalTrackId": "spotify:track:reuse",
                                "trackIds": ["spotify:track:reuse"],
                                "title": "Reuse Track",
                            }
                        ],
                        "track_context": {
                            "title": "Reuse Track",
                            "trackId": "spotify:track:reuse",
                        },
                    },
                )
                link = connection.execute(
                    """
                    SELECT asset_id, source
                    FROM visual_asset_links AS links
                    JOIN track_identifiers AS identifiers
                      ON identifiers.canonical_track_id = links.canonical_track_id
                    WHERE identifiers.value = ?
                    """,
                    ("spotify:track:reuse",),
                ).fetchone()

            self.assertEqual(reused, "asset_existing_track")
            self.assertEqual(link["asset_id"], "asset_existing_track")
            self.assertEqual(link["source"], "youtube")

    def test_review_asset_is_not_reused_for_track_context(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"
            candidate = ProviderCandidate(
                provider_id="youtube",
                external_id="reviewclip1",
                title="Review club crowd",
                url="https://www.youtube.com/watch?v=reviewclip1",
            )

            with database_session(database_path) as connection:
                connection.execute(
                    """
                    INSERT INTO assets (
                      id, source_hash, source_path, provider_id, title, status
                    )
                    VALUES (
                      'asset_review_track', 'hash-review-track',
                      '/tmp/review-track.mp4', 'youtube', 'Review Track',
                      'review'
                    )
                    """
                )
                connection.execute(
                    """
                    INSERT INTO downloads (
                      id, asset_id, provider_id, source_url, status,
                      metadata_json
                    )
                    VALUES (
                      'dl_review', 'asset_review_track', 'youtube',
                      ?, 'ingested', '{}'
                    )
                    """,
                    (candidate.url,),
                )

                reused = reuse_existing_candidate(
                    connection,
                    candidate,
                    {
                        "track_links": [
                            {
                                "canonicalTrackId": "spotify:track:review",
                                "trackIds": ["spotify:track:review"],
                            }
                        ]
                    },
                )

            self.assertIsNone(reused)

    def test_track_curator_falls_back_to_ready_library_asset(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"
            summary = CuratorSummary(run_id="curator_test", style="techno")
            config = CuratorConfig(
                style="techno",
                target_count=1,
                max_downloads=0,
                provider_ids=("youtube",),
                source_metadata={
                    "track_links": [
                        {
                            "canonicalTrackId": "spotify:track:fallback",
                            "trackIds": ["spotify:track:fallback"],
                            "title": "Fallback Track",
                        }
                    ],
                    "track_context": {
                        "title": "Fallback Track",
                        "trackId": "spotify:track:fallback",
                    },
                },
            )

            with database_session(database_path) as connection:
                connection.execute(
                    """
                    INSERT INTO assets (
                      id, source_hash, source_path, provider_id, title, status,
                      duration_seconds, quality_score, motion
                    )
                    VALUES (
                      'asset_fallback', 'hash-fallback',
                      '/tmp/fallback.mp4', 'youtube',
                      'Warehouse rave crowd footage', 'ready',
                      120, 0.82, 0.7
                    )
                    """
                )
                asset_id = append_fallback_ready_asset(
                    connection,
                    summary,
                    config,
                )
                link = connection.execute(
                    """
                    SELECT asset_id, source, match_score
                    FROM visual_asset_links AS links
                    JOIN track_identifiers AS identifiers
                      ON identifiers.canonical_track_id = links.canonical_track_id
                    WHERE identifiers.value = ?
                    """,
                    ("spotify:track:fallback",),
                ).fetchone()

            self.assertEqual(asset_id, "asset_fallback")
            self.assertEqual(summary.ready_asset_ids, ["asset_fallback"])
            self.assertEqual(summary.candidate_status_counts["fallback-ready"], 1)
            self.assertEqual(link["asset_id"], "asset_fallback")
            self.assertEqual(link["source"], "youtube:library-fallback")
