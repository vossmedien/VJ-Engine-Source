from __future__ import annotations

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from vj_engine.curator import Curator, CuratorConfig
from vj_engine.curator_query_budget import (
    MAX_CURATOR_QUERY_PLAN,
    query_limit_for_curator,
    query_window_for_curator,
    result_limit_for_provider,
)
from vj_engine.database import database_session
from vj_engine.query_planner import build_query_plan


class CuratorQueryBudgetTests(unittest.TestCase):
    def test_uses_default_query_budget_without_autopilot_metadata(self) -> None:
        self.assertEqual(query_limit_for_curator(CuratorConfig()), 18)

    def test_uses_bounded_autopilot_query_budget(self) -> None:
        self.assertEqual(
            query_limit_for_curator(
                CuratorConfig(source_metadata={"autopilot_query_limit": 4})
            ),
            4,
        )
        self.assertEqual(
            query_limit_for_curator(
                CuratorConfig(source_metadata={"autopilot_query_limit": 99})
            ),
            18,
        )

    def test_keeps_a_larger_rotating_plan_than_the_per_run_budget(self) -> None:
        plan = build_query_plan(
            "lastmile,dancer,footage,urban,night,house,crowd,retro,disco",
            max_queries=MAX_CURATOR_QUERY_PLAN,
        )

        self.assertEqual(len(plan.queries), 72)
        self.assertGreater(len(plan.queries), query_limit_for_curator(CuratorConfig()))

    def test_uses_provider_specific_result_limits(self) -> None:
        self.assertEqual(result_limit_for_provider("pexels", 80), 80)
        self.assertEqual(result_limit_for_provider("pixabay", 80), 80)
        self.assertEqual(result_limit_for_provider("youtube", 80), 12)
        self.assertEqual(result_limit_for_provider("local-folder", 80), 80)

    def test_rotates_bounded_query_windows_across_continuations(self) -> None:
        queries = tuple(f"query-{index}" for index in range(10))

        first = query_window_for_curator(
            queries,
            CuratorConfig(
                source_metadata={
                    "autopilot_continuation_attempt": 1,
                    "autopilot_query_limit": 4,
                }
            ),
        )
        second = query_window_for_curator(
            queries,
            CuratorConfig(
                source_metadata={
                    "autopilot_continuation_attempt": 2,
                    "autopilot_query_limit": 4,
                }
            ),
        )
        third = query_window_for_curator(
            queries,
            CuratorConfig(
                source_metadata={
                    "autopilot_continuation_attempt": 3,
                    "autopilot_query_limit": 4,
                }
            ),
        )

        self.assertEqual(first, ("query-0", "query-1", "query-2", "query-3"))
        self.assertEqual(second, ("query-4", "query-5", "query-6", "query-7"))
        self.assertEqual(third, ("query-8", "query-9", "query-0", "query-1"))

    def test_rotates_query_windows_across_pool_attempts(self) -> None:
        queries = tuple(f"query-{index}" for index in range(10))
        first = query_window_for_curator(
            queries,
            CuratorConfig(
                source_metadata={"pool_attempt": 1, "autopilot_query_limit": 4}
            ),
        )
        second = query_window_for_curator(
            queries,
            CuratorConfig(
                source_metadata={"pool_attempt": 2, "autopilot_query_limit": 4}
            ),
        )

        self.assertEqual(first, ("query-0", "query-1", "query-2", "query-3"))
        self.assertEqual(second, ("query-4", "query-5", "query-6", "query-7"))

    def test_rotates_query_windows_across_event_set_tracks(self) -> None:
        queries = tuple(f"query-{index}" for index in range(10))
        rotated = query_window_for_curator(
            queries,
            CuratorConfig(
                source_metadata={
                    "track_query_rotation": 3,
                    "autopilot_query_limit": 4,
                }
            ),
        )

        self.assertEqual(rotated, ("query-8", "query-9", "query-0", "query-1"))

    def test_curator_limits_provider_search_calls_for_long_sets(self) -> None:
        class EmptyProvider:
            provider_id = "pexels"
            priority = 80
            enabled = True

            def __init__(self) -> None:
                self.queries: list[str] = []
                self.limits: list[int] = []

            def search(self, query: str, limit: int = 8) -> list[object]:
                self.queries.append(query)
                self.limits.append(limit)
                return []

        provider = EmptyProvider()
        config = CuratorConfig(
            source_metadata={"autopilot_query_limit": 4},
            per_query_limit=80,
            target_count=1,
        )

        with TemporaryDirectory() as temporary_directory:
            summary = Curator([provider], config).run(Path(temporary_directory))

        self.assertEqual(len(summary.queries), 4)
        self.assertEqual(provider.queries, summary.queries)
        self.assertEqual(provider.limits, [80, 80, 80, 80])

    def test_event_set_can_reuse_a_ready_asset_before_network_search(self) -> None:
        class UnexpectedSearchProvider:
            provider_id = "youtube"
            priority = 40
            enabled = True
            search_calls = 0

            def search(self, _query: str, limit: int = 8) -> list[object]:
                self.search_calls += 1
                return []

        provider = UnexpectedSearchProvider()
        config = CuratorConfig(
            style="party crowd footage",
            target_count=1,
            max_downloads=3,
            provider_ids=("youtube",),
            source_metadata={
                "track_links": [
                    {
                        "canonicalTrackId": "spotify:track:ready-first",
                        "trackIds": ["spotify:track:ready-first"],
                    }
                ],
                "prefer_ready_library_asset": True,
            },
        )
        with TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            with database_session(data_dir / "library.sqlite3") as connection:
                connection.execute(
                    """
                    INSERT INTO assets (
                      id, source_hash, source_path, provider_id, title, status,
                      duration_seconds, quality_score, motion
                    ) VALUES (
                      'asset_ready', 'hash-ready', '/tmp/ready.mp4', 'youtube',
                      'Nightclub crowd party footage', 'ready', 120, 0.8, 0.7
                    )
                    """
                )
            summary = Curator([provider], config).run(data_dir)

        self.assertEqual(provider.search_calls, 0)
        self.assertEqual(summary.ready_asset_ids, ["asset_ready"])
        self.assertEqual(summary.candidate_status_counts["fallback-ready"], 1)


if __name__ == "__main__":
    unittest.main()
