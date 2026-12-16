from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from vj_engine.curator import (
    CuratorConfig,
    CuratorSummary,
    append_fallback_ready_asset,
    reuse_existing_candidate,
)
from vj_engine.database import database_session
from vj_engine.providers import ProviderCandidate
from vj_engine.track_links import visual_asset_link_allowed


class CuratorExclusionTests(unittest.TestCase):
    def test_existing_candidate_respects_source_metadata_exclusions(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"
            candidate = ProviderCandidate(
                provider_id="youtube",
                external_id="excludeclip1",
                title="Known club crowd",
                url="https://www.youtube.com/watch?v=excludeclip1",
            )

            with database_session(database_path) as connection:
                connection.execute(
                    """
                    INSERT INTO assets (
                      id, source_hash, source_path, provider_id, title, status
                    )
                    VALUES (
                      'asset_excluded_track', 'hash-excluded-track',
                      '/tmp/excluded-track.mp4', 'youtube', 'Excluded Track',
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
                      'dl_excluded', 'asset_excluded_track', 'youtube',
                      ?, 'ingested', '{}'
                    )
                    """,
                    (candidate.url,),
                )
                reused = reuse_existing_candidate(
                    connection,
                    candidate,
                    {
                        "excluded_asset_ids": ["asset_excluded_track"],
                        "track_links": [
                            {
                                "canonicalTrackId": "spotify:track:excluded",
                                "trackIds": ["spotify:track:excluded"],
                            }
                        ],
                    },
                )

            self.assertIsNone(reused)

    def test_track_curator_fallback_skips_excluded_ready_assets(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"
            summary = CuratorSummary(run_id="curator_test", style="techno")
            config = CuratorConfig(
                style="techno",
                target_count=1,
                max_downloads=0,
                provider_ids=("youtube",),
                source_metadata={
                    "excluded_asset_ids": ["asset_first"],
                    "track_links": [
                        {
                            "canonicalTrackId": "spotify:track:fallback-two",
                            "trackIds": ["spotify:track:fallback-two"],
                        }
                    ],
                },
            )

            with database_session(database_path) as connection:
                for asset_id, quality_score in (
                    ("asset_first", 0.95),
                    ("asset_second", 0.75),
                ):
                    connection.execute(
                        """
                        INSERT INTO assets (
                          id, source_hash, source_path, provider_id, title,
                          status, duration_seconds, quality_score, motion
                        )
                        VALUES (?, ?, ?, 'youtube',
                          'Warehouse rave crowd footage', 'ready',
                          120, ?, 0.7
                        )
                        """,
                        (
                            asset_id,
                            f"hash-{asset_id}",
                            f"/tmp/{asset_id}.mp4",
                            quality_score,
                        ),
                    )
                asset_id = append_fallback_ready_asset(
                    connection,
                    summary,
                    config,
                )

            self.assertEqual(asset_id, "asset_second")
            self.assertEqual(summary.ready_asset_ids, ["asset_second"])

    def test_track_curator_fallback_does_not_relink_the_same_asset(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"
            config = CuratorConfig(
                provider_ids=("youtube",),
                source_metadata={
                    "track_links": [
                        {
                            "canonicalTrackId": "spotify:track:one-asset",
                            "trackIds": ["spotify:track:one-asset"],
                        }
                    ]
                },
            )
            with database_session(database_path) as connection:
                connection.execute(
                    """
                    INSERT INTO assets (
                      id, source_hash, source_path, provider_id, title, status,
                      duration_seconds, quality_score, motion
                    ) VALUES (
                      'asset_only', 'hash-only', '/tmp/only.mp4', 'youtube',
                      'Nightclub crowd footage', 'ready', 120, 0.8, 0.7
                    )
                    """
                )
                first = append_fallback_ready_asset(
                    connection,
                    CuratorSummary(run_id="first", style="party"),
                    config,
                )
                second = append_fallback_ready_asset(
                    connection,
                    CuratorSummary(run_id="second", style="party"),
                    config,
                )

            self.assertEqual(first, "asset_only")
            self.assertIsNone(second)

    def test_event_set_asset_reuse_is_bounded_but_idempotent(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"
            with database_session(database_path) as connection:
                connection.execute(
                    """
                    INSERT INTO assets (
                      id, source_hash, source_path, provider_id, title, status
                    ) VALUES (
                      'asset_shared', 'hash-shared', '/tmp/shared.mp4',
                      'youtube', 'Shared', 'ready'
                    )
                    """
                )
                for index in range(4):
                    connection.execute(
                        """
                        INSERT INTO canonical_tracks (
                          id, canonical_key, title, artist
                        ) VALUES (?, ?, ?, 'Artist')
                        """,
                        (
                            f"legacy:existing-{index}",
                            f"legacy:existing-{index}",
                            f"Track {index}",
                        ),
                    )
                    connection.execute(
                        """
                        INSERT INTO visual_asset_links (
                          canonical_track_id, asset_id, source
                        ) VALUES (?, 'asset_shared', 'youtube')
                        """,
                        (f"legacy:existing-{index}",),
                    )
                existing = visual_asset_link_allowed(
                    connection,
                    "asset_shared",
                    {
                        "track_links": [
                            {
                                "canonicalTrackId": "legacy:existing-0",
                                "trackIds": ["legacy:existing-0"],
                            }
                        ],
                        "max_track_links_per_asset": 4,
                    },
                )
                new_track = visual_asset_link_allowed(
                    connection,
                    "asset_shared",
                    {
                        "track_links": [
                            {
                                "canonicalTrackId": "new-track",
                                "trackIds": ["new-track"],
                            }
                        ],
                        "max_track_links_per_asset": 4,
                    },
                )

            self.assertTrue(existing)
            self.assertFalse(new_track)


if __name__ == "__main__":
    unittest.main()
