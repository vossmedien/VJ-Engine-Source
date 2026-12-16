from __future__ import annotations

import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from vj_engine.analysis import analyze_library, run_analysis_smoke
from vj_engine.curator import offline_library_summary
from vj_engine.database import connect_database, database_session, migrate_database
from vj_engine.ingest import IngestOptions, create_test_video, ingest_files
from vj_engine.media_tools import resolve_media_tools, run_command


class AnalysisTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tools = resolve_media_tools()

    def test_migration_adds_analysis_schema_to_existing_library(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "library.sqlite3"

            with closing(connect_database(database_path)) as connection:
                connection.execute(
                    """
                    CREATE TABLE assets (
                      id TEXT PRIMARY KEY,
                      source_hash TEXT NOT NULL UNIQUE,
                      source_path TEXT NOT NULL,
                      provider_id TEXT NOT NULL,
                      title TEXT NOT NULL,
                      status TEXT NOT NULL,
                      error_message TEXT,
                      duration_seconds REAL NOT NULL DEFAULT 0,
                      width INTEGER NOT NULL DEFAULT 0,
                      height INTEGER NOT NULL DEFAULT 0,
                      fps REAL NOT NULL DEFAULT 0,
                      video_codec TEXT,
                      audio_codec TEXT,
                      container TEXT,
                      brightness REAL NOT NULL DEFAULT 0,
                      motion REAL NOT NULL DEFAULT 0,
                      score REAL NOT NULL DEFAULT 0,
                      proxy_path TEXT,
                      poster_path TEXT,
                      thumbnail_path TEXT,
                      metadata_json TEXT NOT NULL DEFAULT '{}',
                      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                    )
                    """
                )
                migrate_database(connection)
                columns = {
                    row["name"]
                    for row in connection.execute("PRAGMA table_info(assets)")
                    .fetchall()
                }
                tables = {
                    row["name"]
                    for row in connection.execute(
                        "SELECT name FROM sqlite_master WHERE type = 'table'"
                    ).fetchall()
                }

            self.assertIn("quality_score", columns)
            self.assertIn("analysis_version", columns)
            self.assertIn("analyzed_at", columns)
            self.assertIn("asset_analysis", tables)

    def test_ingest_persists_quality_analysis_and_tags(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "motion.mp4"
            create_test_video(
                source,
                pattern="testsrc2",
                duration_seconds=2.0,
                tools=self.tools,
            )

            result = ingest_files([source], IngestOptions(data_dir=data_dir))[0]

            with database_session(data_dir / "library.sqlite3") as connection:
                analysis = connection.execute(
                    """
                    SELECT status, quality_score, colorfulness, tags_json
                    FROM asset_analysis
                    WHERE asset_id = ?
                    """,
                    (result.asset_id,),
                ).fetchone()
                tags = {
                    row["label"]
                    for row in connection.execute(
                        """
                        SELECT tags.label
                        FROM tags
                        JOIN asset_tags ON asset_tags.tag_id = tags.id
                        WHERE asset_tags.asset_id = ?
                        """,
                        (result.asset_id,),
                    ).fetchall()
                }

            self.assertEqual(analysis["status"], "completed")
            self.assertGreater(float(analysis["quality_score"]), 0)
            self.assertGreaterEqual(float(analysis["colorfulness"]), 0)
            self.assertIn("heuristic-analysis", tags)
            self.assertIn("provider-local-folder", tags)

    def test_analysis_run_creates_worker_jobs_for_cached_assets(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "reanalyze.mp4"
            create_test_video(
                source,
                pattern="testsrc2",
                duration_seconds=1.8,
                tools=self.tools,
            )
            ingest_files(
                [source],
                IngestOptions(data_dir=data_dir, analyze=False),
            )

            summary = analyze_library(data_dir, force=True)

            with database_session(data_dir / "library.sqlite3") as connection:
                analysis_jobs = int(
                    connection.execute(
                        """
                        SELECT COUNT(*)
                        FROM jobs
                        WHERE type = 'analysis'
                          AND status = 'completed'
                        """
                    ).fetchone()[0]
                )

            self.assertTrue(summary.ok)
            self.assertGreaterEqual(summary.analyzed_assets, 1)
            self.assertGreaterEqual(analysis_jobs, 1)

    def test_offline_summary_filters_by_quality_and_tags(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "filterable.mp4"
            create_test_video(
                source,
                pattern="testsrc2",
                duration_seconds=2.0,
                tools=self.tools,
            )
            ingest_files([source], IngestOptions(data_dir=data_dir))

            included = offline_library_summary(
                data_dir,
                min_quality_score=0.01,
                required_tags=("video",),
            )
            rejected = offline_library_summary(
                data_dir,
                required_tags=("video",),
                rejected_tags=("video",),
            )

            self.assertGreaterEqual(included["ready_filtered_count"], 1)
            self.assertEqual(rejected["ready_filtered_count"], 0)

    def test_dark_static_video_is_flagged_for_review(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "black.mp4"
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
                    str(source),
                ],
                timeout_seconds=60,
            )

            result = ingest_files([source], IngestOptions(data_dir=data_dir))[0]

            with database_session(data_dir / "library.sqlite3") as connection:
                tags = {
                    row["label"]
                    for row in connection.execute(
                        """
                        SELECT tags.label
                        FROM tags
                        JOIN asset_tags ON asset_tags.tag_id = tags.id
                        WHERE asset_tags.asset_id = ?
                        """,
                        (result.asset_id,),
                    ).fetchall()
                }

            self.assertIn("too-dark", tags)
            self.assertIn("static", tags)
            self.assertIn("needs-review", tags)

    def test_test_pattern_video_is_flagged_for_review(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "bars.mp4"
            create_test_video(
                source,
                pattern="smptebars",
                duration_seconds=2.0,
                tools=self.tools,
            )

            result = ingest_files([source], IngestOptions(data_dir=data_dir))[0]

            with database_session(data_dir / "library.sqlite3") as connection:
                analysis = connection.execute(
                    """
                    SELECT quality_score, metadata_json
                    FROM asset_analysis
                    WHERE asset_id = ?
                    """,
                    (result.asset_id,),
                ).fetchone()
                tags = {
                    row["label"]
                    for row in connection.execute(
                        """
                        SELECT tags.label
                        FROM tags
                        JOIN asset_tags ON asset_tags.tag_id = tags.id
                        WHERE asset_tags.asset_id = ?
                        """,
                        (result.asset_id,),
                    ).fetchall()
                }

            self.assertLess(float(analysis["quality_score"]), 0.25)
            self.assertIn('"test_pattern_score"', analysis["metadata_json"])
            self.assertIn("test-pattern", tags)
            self.assertIn("needs-review", tags)

    def test_analysis_smoke_exercises_real_toolchain(self) -> None:
        payload = run_analysis_smoke()

        self.assertEqual(payload["ok"], True)
        self.assertGreaterEqual(payload["analysis_count"], 1)
        self.assertGreaterEqual(payload["tagged_assets"], 1)
        self.assertGreaterEqual(payload["summary"]["jobs_completed"], 1)


if __name__ == "__main__":
    unittest.main()
