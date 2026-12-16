from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from vj_engine.curator import (
    Curator,
    CuratorConfig,
    CuratorSummary,
    build_curator,
    candidate_already_downloaded,
    candidate_is_excluded_by_keywords,
    candidate_matches_duration,
    candidate_previous_attempt_status,
    offline_library_summary,
    should_stop_discovery,
    youtube_config_for_curator,
)
from vj_engine.curator_smoke import run_curator_smoke
from vj_engine.curator_stock_paging import stock_page_for_curator
from vj_engine.database import LOCAL_PROVIDER_ID, PIXABAY_PROVIDER_ID, database_session
from vj_engine.ingest import IngestOptions, create_test_video, ingest_files
from vj_engine.media_tools import resolve_media_tools, run_command
from vj_engine.providers import ProviderCandidate
from vj_engine.query_planner import build_query_plan, candidate_has_negative_keyword


class CuratorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tools = resolve_media_tools()

    def test_query_planner_covers_requested_visual_profiles_and_negatives(self) -> None:
        plan = build_query_plan(
            "techno,industrial,night,euphoric,urban,sweaty,house,minimal,"
            "rave,abstract,dancer,equalizer,tunnel,laser,crowd"
        )
        joined = " ".join((plan.style, *plan.queries, *plan.positive_keywords))

        for keyword in (
            "techno",
            "industrial",
            "night",
            "euphoric",
            "urban",
            "sweaty",
            "house",
            "minimal",
            "rave",
            "abstract",
            "dancer",
            "equalizer",
            "tunnel",
            "laser",
            "crowd",
        ):
            self.assertIn(keyword, joined)

        self.assertIn("tutorial", plan.negative_keywords)
        self.assertIn("visualizer", plan.negative_keywords)
        self.assertIn("behind the scenes", plan.negative_keywords)
        self.assertIn("official audio", plan.negative_keywords)
        self.assertIn("official video", plan.negative_keywords)
        self.assertIn("music video", plan.negative_keywords)
        self.assertNotIn("commercial", plan.negative_keywords)
        self.assertFalse(any("strobe" in query.lower() for query in plan.queries))
        self.assertFalse(
            any("commercial montage" in query.lower() for query in plan.queries)
        )
        self.assertTrue(
            candidate_has_negative_keyword(
                ProviderCandidate(
                    provider_id=LOCAL_PROVIDER_ID,
                    external_id="x",
                    title="Techno visualizer tutorial",
                    url="file:///tmp/x.mp4",
                ),
                plan.negative_keywords,
            )
        )
        self.assertTrue(
            candidate_has_negative_keyword(
                ProviderCandidate(
                    provider_id=LOCAL_PROVIDER_ID,
                    external_id="behind",
                    title="Very rare Technoviking footage behind the scenes",
                    url="file:///tmp/behind.mp4",
                ),
                plan.negative_keywords,
            )
        )
        self.assertTrue(
            candidate_has_negative_keyword(
                ProviderCandidate(
                    provider_id=LOCAL_PROVIDER_ID,
                    external_id="audio",
                    title="This is how I record perfect audio at live music shows",
                    url="file:///tmp/audio.mp4",
                ),
                plan.negative_keywords,
            )
        )
        self.assertTrue(
            candidate_has_negative_keyword(
                ProviderCandidate(
                    provider_id=LOCAL_PROVIDER_ID,
                    external_id="official-audio",
                    title="Artist - Track (Official Audio)",
                    url="file:///tmp/audio.mp4",
                ),
                plan.negative_keywords,
            )
        )
        self.assertTrue(
            candidate_has_negative_keyword(
                ProviderCandidate(
                    provider_id=LOCAL_PROVIDER_ID,
                    external_id="lights",
                    title=(
                        "MADRIX basic and professional @ Wonderland Maidstone, "
                        "UK in FullHD 1080p"
                    ),
                    url="file:///tmp/lights.mp4",
                ),
                plan.negative_keywords,
            )
        )
        self.assertTrue(
            candidate_has_negative_keyword(
                ProviderCandidate(
                    provider_id=LOCAL_PROVIDER_ID,
                    external_id="flashing",
                    title=(
                        "4K Disco Ball Light I Flashing Disco Lights I "
                        "Light for Dance Floors"
                    ),
                    url="file:///tmp/flashing.mp4",
                ),
                plan.negative_keywords,
            )
        )
        self.assertTrue(
            candidate_has_negative_keyword(
                ProviderCandidate(
                    provider_id=LOCAL_PROVIDER_ID,
                    external_id="official-video",
                    title="Artist - Track (Official Video)",
                    url="file:///tmp/video.mp4",
                ),
                plan.negative_keywords,
            )
        )
        for title in (
            "The Barkhana || Pub || Night Club || Night Life",
            "Score Night Club Chandigarh | Best Party | Best Memories",
            "Waka Waka Biggest flashmob in the Netherlands",
            "Gig Log 03 | Awesome Crowd!",
            "BMPCC4K LOW LIGHT CINEMATIC FILM NIGHT CLUB",
            "Mixed Crowd, One Dance Floor! Javier & Joselyn’s Wedding Party",
            "Risako Industrial Dance Video vol .15",
            "Fred again.. | Boiler Room: London",
            "Stockholm Nightlife After Dark 2026 4K Walk",
            'Psytrance | Dark Techno "Tunnel Within" by Phozz',
            "UNITED WE DANCE ☣ Community Industrial Dance Video",
            "Dark Underground Techno | Progressive Dance Floor Tune - SOAKED",
            "Live Techno with Cristian Varela and the Roland MC-707 GROOVEBOX",
            "Freestyle Dance Moments but they get increasingly more hype",
            '"Girls Night" Teen Hip-Hop Large Group Dance',
            "Youth Flash Mob Dance Leaves Birmingham Crowd Speechless",
            "CrashFest x The Notorious IBE 2024 / HYPEST MOMENTS",
            "JABBAWOCKEEZ at Red Bull BC One 2022 WORLD FINAL NEW YORK",
        ):
            self.assertTrue(
                candidate_has_negative_keyword(
                    ProviderCandidate(
                        provider_id=LOCAL_PROVIDER_ID,
                        external_id=title[:16],
                        title=title,
                        url="file:///tmp/rejected.mp4",
                    ),
                    plan.negative_keywords,
                ),
                title,
            )
        self.assertFalse(
            candidate_has_negative_keyword(
                ProviderCandidate(
                    provider_id=LOCAL_PROVIDER_ID,
                    external_id="x",
                    title="Vintage commercial dance montage",
                    url="file:///tmp/x.mp4",
                ),
                plan.negative_keywords,
            )
        )
        self.assertFalse(
            candidate_is_excluded_by_keywords(
                ProviderCandidate(
                    provider_id=PIXABAY_PROVIDER_ID,
                    external_id="dance",
                    title="Pixabay dancing party crowd footage",
                    url="https://pixabay.com/videos/id-1/",
                ),
                plan.negative_keywords,
            )
        )

    def test_query_planner_supports_calm_open_visual_profiles(self) -> None:
        plan = build_query_plan("yoga,ambient,nature")
        joined = " ".join((plan.style, *plan.queries, *plan.positive_keywords))

        self.assertIn("yoga", joined)
        self.assertIn("ambient", joined)
        self.assertIn("nature", joined)
        self.assertIn("slow atmospheric footage", joined)
        self.assertIn("water movement footage", joined)
        self.assertFalse(any("nightclub crowd" in query for query in plan.queries))

    def test_query_planner_maps_autopilot_motif_phrases_to_profiles(self) -> None:
        plan = build_query_plan(
            "berghain industrial urban club, many sweaty dancers, "
            "yellow unicorn plush toy in the crowd"
        )
        joined = " ".join((plan.style, *plan.queries, *plan.positive_keywords))

        for keyword in ("industrial", "urban", "sweaty", "crowd", "dancer"):
            self.assertIn(keyword, joined)

        self.assertTrue(any("warehouse" in query for query in plan.queries))
        self.assertTrue(any("nightlife" in query for query in plan.queries))
        self.assertFalse(any("plush" in query.lower() for query in plan.queries))
        self.assertFalse(any("unicorn" in query.lower() for query in plan.queries))

    def test_query_planner_supports_late_autopilot_nightlife_profiles(self) -> None:
        plan = build_query_plan("nightlife,footage,broll,disco,archive,crowd")
        joined = " ".join((plan.style, *plan.queries, *plan.positive_keywords))

        for keyword in ("nightlife", "broll", "disco", "archive", "crowd"):
            self.assertIn(keyword, joined)

        self.assertTrue(any("clubgoers" in query for query in plan.queries))
        self.assertTrue(any("b roll" in query for query in plan.queries))
        self.assertTrue(any("archive" in query for query in plan.queries))
        self.assertNotIn("commercial", joined)

    def test_query_planner_turns_object_motifs_into_crowd_profiles(self) -> None:
        plan = build_query_plan("red balloon, gelbes plüschtier, einhorn")
        joined = " ".join((plan.style, *plan.queries, *plan.positive_keywords))

        self.assertIn("crowd", joined)
        self.assertTrue(any("crowd footage" in query for query in plan.queries))
        self.assertFalse(any("balloon" in query.lower() for query in plan.queries))
        self.assertFalse(any("plüschtier" in query.lower() for query in plan.queries))

    def test_duration_filter_rejects_oversized_network_candidates(self) -> None:
        config = CuratorConfig(
            min_candidate_duration_seconds=2,
            max_candidate_duration_seconds=60,
        )

        self.assertFalse(
            candidate_matches_duration(
                ProviderCandidate(
                    provider_id="youtube",
                    external_id="long",
                    title="30 minute visual pack",
                    url="https://www.youtube.com/watch?v=abcdefghijk",
                    duration_seconds=1804,
                ),
                config,
            )
        )
        self.assertTrue(
            candidate_matches_duration(
                ProviderCandidate(
                    provider_id="youtube",
                    external_id="loop",
                    title="7 second VJ loop",
                    url="https://www.youtube.com/watch?v=hihEBGIG5xU",
                    duration_seconds=7,
                ),
                config,
            )
        )
        self.assertTrue(
            candidate_matches_duration(
                ProviderCandidate(
                    provider_id=LOCAL_PROVIDER_ID,
                    external_id="unknown",
                    title="Local clip without indexed duration",
                    url="file:///tmp/local.mp4",
                    duration_seconds=None,
                ),
                config,
            )
        )

    def test_set_autopilot_continuation_uses_later_stock_pages(self) -> None:
        config = CuratorConfig(
            source_metadata={"autopilot_continuation_attempt": 9},
        )

        self.assertEqual(stock_page_for_curator(config), 9)

    def test_set_autopilot_continuation_stock_pages_cycle_safely(self) -> None:
        config = CuratorConfig(
            source_metadata={"autopilot_continuation_attempt": 103},
        )

        self.assertEqual(stock_page_for_curator(config), 3)

    def test_set_autopilot_continuation_reaches_pages_beyond_25(self) -> None:
        config = CuratorConfig(
            source_metadata={"autopilot_continuation_attempt": 28},
        )

        self.assertEqual(stock_page_for_curator(config), 28)

    def test_set_autopilot_allows_hd_youtube_fallbacks(self) -> None:
        autopilot = youtube_config_for_curator(
            CuratorConfig(source_metadata={"operation_scope": "set-autopilot"})
        )
        regular = youtube_config_for_curator(CuratorConfig())

        self.assertEqual((autopilot.min_width, autopilot.min_height), (1280, 720))
        self.assertEqual((regular.min_width, regular.min_height), (1920, 1080))

    def test_known_downloaded_candidate_is_skipped_before_download(self) -> None:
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
                    INSERT INTO downloads (
                      id, provider_id, source_url, status, metadata_json
                    )
                    VALUES ('dl_known', 'youtube', ?, 'ingested', '{}')
                    """,
                    (candidate.url,),
                )

                self.assertTrue(candidate_already_downloaded(connection, candidate))

    def test_known_failed_candidate_is_skipped_before_download(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"
            candidate = ProviderCandidate(
                provider_id="youtube",
                external_id="failedclip1",
                title="Known failed club crowd",
                url="https://www.youtube.com/watch?v=failedclip1",
            )

            with database_session(database_path) as connection:
                connection.execute(
                    """
                    INSERT INTO downloads (
                      id, provider_id, source_url, status, error_message,
                      metadata_json
                    )
                    VALUES ('dl_failed', 'youtube', ?, 'error', 'Private video', '{}')
                    """,
                    (candidate.url,),
                )

                self.assertTrue(candidate_already_downloaded(connection, candidate))

    def test_soft_filtered_candidate_can_be_retried_later(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"
            candidate = ProviderCandidate(
                provider_id="pexels",
                external_id="softfilter1",
                title="People dancing at a club",
                url="https://www.pexels.com/video/people-dancing-123/",
            )

            with database_session(database_path) as connection:
                for status in ("duration-filtered", "off-topic", "rejected"):
                    connection.execute(
                        """
                        INSERT OR REPLACE INTO provider_candidates (
                          id, provider_id, external_id, title, url, status
                        )
                        VALUES (
                          ?, 'pexels', 'softfilter1',
                          'People dancing at a club', ?, ?
                        )
                        """,
                        (f"cand_{status}", candidate.url, status),
                    )

                    self.assertIsNone(
                        candidate_previous_attempt_status(connection, candidate)
                    )

    def test_reused_ready_assets_stop_discovery_without_new_downloads(self) -> None:
        summary = CuratorSummary(
            run_id="curator_test",
            ready_asset_ids=["asset_one"],
            style="techno",
        )
        config = CuratorConfig(target_count=1, max_downloads=3)

        self.assertTrue(should_stop_discovery(summary, ready_before=12, config=config))

    def test_ingest_fingerprint_marks_visual_duplicate(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            first = root / "red-a.mp4"
            second = root / "red-b.mp4"
            create_test_video(
                first,
                pattern="smptebars",
                duration_seconds=1.2,
                tools=self.tools,
            )
            create_test_video(
                second,
                pattern="smptebars",
                duration_seconds=1.8,
                tools=self.tools,
            )

            results = ingest_files([first, second], IngestOptions(data_dir=data_dir))

            self.assertEqual(results[0].status, "ready")
            self.assertEqual(results[1].status, "duplicate")
            self.assertEqual(results[1].duplicate_of, results[0].asset_id)
            self.assertEqual(results[1].fingerprint, results[0].fingerprint)

            with database_session(data_dir / "library.sqlite3") as connection:
                ready_count = scalar(
                    connection,
                    "SELECT COUNT(*) FROM assets WHERE status = 'ready'",
                )
                duplicate_count = scalar(
                    connection,
                    "SELECT COUNT(*) FROM assets WHERE status = 'duplicate'",
                )

            self.assertEqual(ready_count, 1)
            self.assertEqual(duplicate_count, 1)

    def test_local_curator_fills_library_and_stays_offline_after_cache(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = root / "local"
            data_dir = root / "data"
            source_dir.mkdir()
            create_test_video(
                source_dir / "techno-tunnel.mp4",
                pattern="testsrc2",
                duration_seconds=1.2,
                tools=self.tools,
            )
            create_test_video(
                source_dir / "laser-bars.mp4",
                pattern="smptebars",
                duration_seconds=1.4,
                tools=self.tools,
            )
            config = CuratorConfig(
                style="techno+laser",
                target_count=2,
                max_downloads=2,
                provider_ids=(LOCAL_PROVIDER_ID,),
                local_paths=(source_dir,),
            )

            summary = build_curator(config, data_dir).run(data_dir)
            offline = offline_library_summary(data_dir)

            self.assertEqual(summary.status, "completed")
            self.assertEqual(summary.downloads_attempted, 2)
            self.assertGreaterEqual(summary.ready_assets, 2)
            self.assertGreaterEqual(len(summary.ready_asset_ids), 2)
            self.assertEqual(offline["network_required"], False)
            self.assertGreaterEqual(offline["ready_count"], 2)

    def test_curator_persists_track_context_metadata(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = root / "local"
            data_dir = root / "data"
            source_dir.mkdir()
            create_test_video(
                source_dir / "track-context.mp4",
                pattern="testsrc2",
                duration_seconds=1.2,
                tools=self.tools,
            )
            config = CuratorConfig(
                style="techno",
                target_count=1,
                max_downloads=1,
                provider_ids=(LOCAL_PROVIDER_ID,),
                local_paths=(source_dir,),
                source_metadata={
                    "track_context": {
                        "artist": "DJ Test",
                        "bpm": 132,
                        "genre": "Dark Techno",
                        "title": "Track One",
                    }
                },
            )

            summary = build_curator(config, data_dir).run(data_dir)

            self.assertEqual(summary.status, "completed")
            self.assertEqual(len(summary.ready_asset_ids), 1)
            with database_session(data_dir / "library.sqlite3") as connection:
                row = connection.execute(
                    "SELECT metadata_json FROM assets WHERE status = 'ready' LIMIT 1"
                ).fetchone()

            self.assertIsNotNone(row)
            metadata = json.loads(row["metadata_json"])
            self.assertEqual(
                metadata["provider"]["metadata"]["track_context"]["title"],
                "Track One",
            )
            self.assertEqual(
                metadata["provider"]["metadata"]["track_context"]["bpm"],
                132,
            )

    def test_curator_stops_after_target_count_is_reached(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = root / "local"
            data_dir = root / "data"
            source_dir.mkdir()
            create_test_video(
                source_dir / "techno-a.mp4",
                pattern="testsrc2",
                duration_seconds=1.2,
                tools=self.tools,
            )
            create_test_video(
                source_dir / "techno-b.mp4",
                pattern="testsrc2",
                duration_seconds=1.4,
                tools=self.tools,
            )
            config = CuratorConfig(
                style="techno",
                target_count=1,
                max_downloads=3,
                provider_ids=(LOCAL_PROVIDER_ID,),
                local_paths=(source_dir,),
            )

            summary = build_curator(config, data_dir).run(data_dir)

            self.assertEqual(summary.status, "completed")
            self.assertEqual(summary.downloads_attempted, 1)
            self.assertEqual(summary.ready_assets, 1)

    def test_curator_second_run_does_not_download_existing_candidates(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = root / "local"
            data_dir = root / "data"
            source_dir.mkdir()
            create_test_video(
                source_dir / "techno-a.mp4",
                pattern="testsrc2",
                duration_seconds=1.2,
                tools=self.tools,
            )
            config = CuratorConfig(
                style="techno",
                target_count=1,
                max_downloads=1,
                provider_ids=(LOCAL_PROVIDER_ID,),
                local_paths=(source_dir,),
            )

            first = build_curator(config, data_dir).run(data_dir)
            second = build_curator(config, data_dir).run(data_dir)

            self.assertEqual(first.status, "completed")
            self.assertEqual(first.ready_assets, 1)
            self.assertEqual(len(first.ready_asset_ids), 1)
            self.assertEqual(second.downloads_attempted, 0)
            self.assertGreaterEqual(second.candidates_rejected, 1)

    def test_curator_isolates_unexpected_provider_download_errors(self) -> None:
        class BrokenProvider:
            provider_id = LOCAL_PROVIDER_ID
            priority = 100
            enabled = True

            def search(
                self,
                query: str,
                limit: int = 8,
            ) -> list[ProviderCandidate]:
                return [
                    ProviderCandidate(
                        provider_id=self.provider_id,
                        external_id="bad-download",
                        title="Real club crowd dancing footage",
                        url="https://example.test/bad-download.mp4",
                        duration_seconds=90,
                    )
                ]

            def download_candidate(
                self,
                candidate: ProviderCandidate,
                data_dir: Path | None = None,
            ) -> object:
                raise RuntimeError("database is locked")

        with tempfile.TemporaryDirectory() as temporary_directory:
            config = CuratorConfig(
                style="techno",
                target_count=1,
                max_downloads=1,
                per_query_limit=1,
            )

            summary = Curator([BrokenProvider()], config).run(
                Path(temporary_directory)
            )

            self.assertEqual(summary.status, "completed")
            self.assertEqual(summary.downloads_attempted, 1)
            self.assertIn(
                f"{LOCAL_PROVIDER_ID}:bad-download",
                summary.provider_errors,
            )
            self.assertEqual(summary.candidate_status_counts["error"], 1)

    def test_curator_quality_filter_prefers_better_assets(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = root / "local"
            data_dir = root / "data"
            source_dir.mkdir()
            create_test_video(
                source_dir / "techno-motion.mp4",
                pattern="testsrc2",
                duration_seconds=2.0,
                tools=self.tools,
            )
            run_command(
                [
                    str(self.tools.ffmpeg),
                    "-hide_banner",
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=320x180:r=30",
                    "-t",
                    "1.800",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    str(source_dir / "techno-static.mp4"),
                ],
                timeout_seconds=60,
            )
            config = CuratorConfig(
                style="techno",
                target_count=2,
                max_downloads=2,
                provider_ids=(LOCAL_PROVIDER_ID,),
                local_paths=(source_dir,),
                min_quality_score=0.35,
                rejected_tags=("static",),
            )

            summary = build_curator(config, data_dir).run(data_dir)
            offline = offline_library_summary(
                data_dir,
                min_quality_score=0.35,
                rejected_tags=("static",),
            )

            self.assertEqual(summary.status, "completed")
            self.assertGreaterEqual(summary.ready_assets, 1)
            self.assertGreaterEqual(summary.quality_filtered, 1)
            self.assertGreaterEqual(offline["ready_filtered_count"], 1)

    def test_curator_smoke_exercises_autonomous_path(self) -> None:
        payload = run_curator_smoke()

        self.assertEqual(payload["ok"], True)
        self.assertEqual(payload["summary"]["status"], "completed")
        self.assertGreaterEqual(payload["offline"]["ready_count"], 1)
        self.assertEqual(payload["offline"]["network_required"], False)


def scalar(connection, query: str) -> int:
    return int(connection.execute(query).fetchone()[0])


if __name__ == "__main__":
    unittest.main()
