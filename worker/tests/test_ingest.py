from __future__ import annotations

import hashlib
import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from subprocess import CompletedProcess
from threading import Lock
from unittest.mock import patch

import vj_engine.ingest as ingest_module
from vj_engine.database import (
    AI_GOOGLE_PROVIDER_ID,
    LOCAL_PROVIDER_ID,
    UPLOADS_PROVIDER_ID,
    connect_database,
    database_session,
    migrate_database,
)
from vj_engine.ingest import (
    IngestOptions,
    build_segments,
    create_test_video,
    ingest_files,
    migrate_library,
    run_ingest_smoke,
)
from ingest_test_support import playback_metadata, scalar
from vj_engine.media_tools import (
    MediaToolError,
    VideoStats,
    detect_scene_cuts,
    parse_fraction,
    probe_video,
    resolve_media_tools,
    run_command,
    sample_effective_fps,
    transcode_proxy,
)


class IngestCoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tools = resolve_media_tools()

    def test_migration_creates_library_tables_and_provider(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            payload = migrate_library(Path(temporary_directory))

            self.assertTrue(Path(payload["database"]).is_file())
            self.assertIn("assets", payload["tables"])
            self.assertIn("segments", payload["tables"])
            self.assertIn("visual_asset_links", payload["tables"])
            self.assertIn("canonical_tracks", payload["tables"])
            self.assertIn("jobs", payload["tables"])

            with database_session(Path(payload["database"])) as connection:
                provider = connection.execute(
                    "SELECT id, kind FROM providers WHERE id = ?",
                    (LOCAL_PROVIDER_ID,),
                ).fetchone()

            self.assertIsNotNone(provider)
            self.assertEqual(provider["kind"], "local")

            with database_session(Path(payload["database"])) as connection:
                provider_ids = {
                    row["id"]
                    for row in connection.execute("SELECT id FROM providers")
                }

            self.assertIn(UPLOADS_PROVIDER_ID, provider_ids)
            self.assertIn(AI_GOOGLE_PROVIDER_ID, provider_ids)

    def test_database_connections_wait_for_parallel_worker_writes(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "library.sqlite3"

            with closing(connect_database(database_path)) as connection:
                busy_timeout = connection.execute(
                    "PRAGMA busy_timeout",
                ).fetchone()[0]
                journal_mode = connection.execute(
                    "PRAGMA journal_mode",
                ).fetchone()[0]

            self.assertEqual(busy_timeout, 30000)
            self.assertEqual(journal_mode, "wal")

    def test_effective_fps_counts_unique_frames(self) -> None:
        completed = CompletedProcess(
            args=[],
            returncode=0,
            stdout="frame=1\nprogress=continue\nframe=135\nprogress=end\n",
            stderr="",
        )

        with patch("vj_engine.media_tools.run_command", return_value=completed):
            effective_fps = sample_effective_fps(
                Path("fake-60.mp4"),
                duration_seconds=30,
                nominal_fps=60,
                tools=self.tools,
            )

        self.assertEqual(effective_fps, 45)

    def test_effective_fps_falls_back_to_nominal_when_measurement_fails(self) -> None:
        completed = CompletedProcess(
            args=[], returncode=1, stdout="", stderr="decode failed"
        )

        with patch("vj_engine.media_tools.run_command", return_value=completed):
            effective_fps = sample_effective_fps(
                Path("broken.mp4"),
                duration_seconds=30,
                nominal_fps=59.94,
                tools=self.tools,
            )

        self.assertEqual(effective_fps, 59.94)

    def test_ingest_releases_write_lock_before_media_analysis(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "parallel.mp4"
            source.write_bytes(b"media analysis is mocked")
            migrate_library(data_dir)
            database_path = data_dir / "library.sqlite3"

            def probe_with_parallel_write(*_args):
                with closing(sqlite3.connect(database_path, timeout=0.05)) as writer:
                    writer.execute("PRAGMA busy_timeout = 50")
                    writer.execute(
                        "INSERT INTO providers (id, name, kind) VALUES (?, ?, ?)",
                        ("parallel-test", "Parallel test", "test"),
                    )
                    writer.commit()
                raise ValueError("stop after lock probe")

            with patch(
                "vj_engine.ingest.probe_video",
                side_effect=probe_with_parallel_write,
            ):
                result = ingest_files(
                    [source],
                    IngestOptions(data_dir=data_dir),
                )[0]

            with database_session(database_path) as connection:
                provider = connection.execute(
                    "SELECT id FROM providers WHERE id = ?",
                    ("parallel-test",),
                ).fetchone()

            self.assertEqual(result.status, "error")
            self.assertIsNotNone(provider)

    def test_parallel_ingest_transcodes_same_asset_only_once(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "parallel-asset.mp4"
            create_test_video(
                source,
                pattern="testsrc2",
                duration_seconds=1.0,
                tools=self.tools,
            )
            migrate_library(data_dir)
            real_transcode = ingest_module.transcode_proxy
            transcode_calls = 0
            calls_lock = Lock()

            def counted_transcode(*args, **kwargs):
                nonlocal transcode_calls
                with calls_lock:
                    transcode_calls += 1
                return real_transcode(*args, **kwargs)

            def run_ingest():
                return ingest_files(
                    [source],
                    IngestOptions(data_dir=data_dir),
                )[0]

            with patch(
                "vj_engine.ingest.transcode_proxy",
                side_effect=counted_transcode,
            ):
                with ThreadPoolExecutor(max_workers=2) as executor:
                    results = list(executor.map(lambda _index: run_ingest(), range(2)))

            self.assertEqual(transcode_calls, 1)
            self.assertEqual([result.status for result in results], ["ready", "ready"])
            self.assertEqual(sum(result.deduped for result in results), 1)

    def test_migration_upgrades_existing_assets_table_before_fingerprint_index(self) -> None:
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
                    for row in connection.execute("PRAGMA table_info(assets)").fetchall()
                }
                indexes = {
                    row["name"]
                    for row in connection.execute("PRAGMA index_list(assets)").fetchall()
                }

            self.assertIn("fingerprint", columns)
            self.assertIn("duplicate_of", columns)
            self.assertIn("idx_assets_fingerprint", indexes)

    def test_parse_fraction_handles_video_frame_rates(self) -> None:
        self.assertEqual(parse_fraction("30000/1001"), 29.97)
        self.assertEqual(parse_fraction("30/1"), 30)
        self.assertEqual(parse_fraction("0/0"), 0)
        self.assertEqual(parse_fraction("24"), 24)

    def test_compatible_h264_mp4_is_reencoded_as_cfr_proxy(self) -> None:
        metadata = playback_metadata(fps=60)
        completed = CompletedProcess(args=[], returncode=0, stdout="", stderr="")

        with patch("vj_engine.media_tools.run_command", return_value=completed) as run:
            transcode_proxy(Path("source.mp4"), Path("proxy.mp4"), metadata, self.tools)

        command = run.call_args.args[0]
        video_filter = command[command.index("-vf") + 1]
        self.assertEqual(command[command.index("-c:v") + 1], "libx264")
        self.assertIn("fps=60", video_filter.split(","))
        self.assertEqual(command[command.index("-fps_mode") + 1], "cfr")

    def test_cfr_proxy_preserves_23_976_and_caps_120_at_60(self) -> None:
        completed = CompletedProcess(args=[], returncode=0, stdout="", stderr="")

        with patch("vj_engine.media_tools.run_command", return_value=completed) as run:
            transcode_proxy(
                Path("source.mkv"),
                Path("proxy.mp4"),
                playback_metadata(fps=23.976, codec="vp9", container="matroska"),
                self.tools,
            )
            transcode_proxy(
                Path("source-high-fps.mkv"),
                Path("proxy-high-fps.mp4"),
                playback_metadata(fps=120, codec="vp9", container="matroska"),
                self.tools,
            )

        normal_command = run.call_args_list[0].args[0]
        high_fps_command = run.call_args_list[1].args[0]
        normal_filter = normal_command[normal_command.index("-vf") + 1]
        high_fps_filter = high_fps_command[high_fps_command.index("-vf") + 1]
        self.assertIn("fps=23.976", normal_filter.split(","))
        self.assertIn("fps=60", high_fps_filter.split(","))
        self.assertEqual(normal_command[normal_command.index("-fps_mode") + 1], "cfr")
        self.assertEqual(high_fps_command[high_fps_command.index("-fps_mode") + 1], "cfr")

    def test_ingest_valid_media_creates_assets_cache_segments_and_jobs(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            first = root / "first.mp4"
            second = root / "second.mp4"
            create_test_video(first, pattern="testsrc2", duration_seconds=2.0, tools=self.tools)
            create_test_video(second, pattern="smptebars", duration_seconds=1.5, tools=self.tools)

            first_run = ingest_files([first, second], IngestOptions(data_dir=data_dir))
            second_run = ingest_files([first], IngestOptions(data_dir=data_dir))

            self.assertEqual([result.status for result in first_run], ["ready", "ready"])
            self.assertEqual(second_run[0].status, "ready")
            self.assertFalse(first_run[0].deduped)
            self.assertTrue(second_run[0].deduped)

            for result in first_run:
                self.assertIsNotNone(result.proxy_path)
                self.assertIsNotNone(result.poster_path)
                self.assertTrue(Path(result.proxy_path or "").is_file())
                self.assertTrue(Path(result.poster_path or "").is_file())
                self.assertGreater(result.duration_seconds, 0)
                self.assertGreater(result.width, 0)
                self.assertGreaterEqual(result.score, 0)

            proxy_metadata = probe_video(Path(first_run[0].proxy_path or ""), self.tools)
            self.assertEqual(proxy_metadata.video_codec, "h264")
            self.assertLessEqual(proxy_metadata.width, 1920)

            with database_session(data_dir / "library.sqlite3") as connection:
                ready_assets = connection.execute(
                    "SELECT metadata_json, proxy_path FROM assets WHERE status = 'ready'"
                ).fetchall()
                asset_count = scalar(connection, "SELECT COUNT(*) FROM assets")
                ready_count = scalar(
                    connection,
                    "SELECT COUNT(*) FROM assets WHERE status = 'ready'",
                )
                segment_count = scalar(connection, "SELECT COUNT(*) FROM segments")
                completed_jobs = scalar(
                    connection,
                    "SELECT COUNT(*) FROM jobs WHERE status = 'completed'",
                )
                tag_count = scalar(connection, "SELECT COUNT(*) FROM asset_tags")

            self.assertEqual(asset_count, 2)
            self.assertEqual(ready_count, 2)
            self.assertGreaterEqual(segment_count, 2)
            self.assertEqual(completed_jobs, 3)
            self.assertGreaterEqual(tag_count, 2)
            for asset in ready_assets:
                proxy_path = Path(asset["proxy_path"])
                proxy_metadata = probe_video(proxy_path, self.tools)
                persisted_metadata = json.loads(asset["metadata_json"])
                self.assertGreater(persisted_metadata["proxy_frame_rate"], 0)
                self.assertLessEqual(persisted_metadata["proxy_frame_rate"], 60)
                self.assertEqual(
                    persisted_metadata["proxy_frame_rate"],
                    proxy_metadata.fps,
                )
                self.assertEqual(persisted_metadata["proxy_frame_rate_mode"], "cfr")
                self.assertEqual(
                    persisted_metadata["proxy_sha256"],
                    hashlib.sha256(proxy_path.read_bytes()).hexdigest(),
                )

    def test_transcode_disabled_legacy_asset_has_no_cfr_marker(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "legacy.mp4"
            create_test_video(
                source,
                pattern="testsrc2",
                duration_seconds=1.0,
                tools=self.tools,
            )

            result = ingest_files(
                [source],
                IngestOptions(
                    data_dir=data_dir,
                    transcode=False,
                    poster=False,
                    scene_detection=False,
                    analyze=False,
                ),
            )[0]

            with database_session(data_dir / "library.sqlite3") as connection:
                row = connection.execute(
                    "SELECT metadata_json FROM assets WHERE id = ?",
                    (result.asset_id,),
                ).fetchone()

            metadata = json.loads(row["metadata_json"])
            self.assertEqual(result.status, "ready")
            self.assertNotIn("proxy_frame_rate", metadata)
            self.assertNotIn("proxy_frame_rate_mode", metadata)
            self.assertNotIn("proxy_sha256", metadata)

    def test_failed_proxy_verification_stays_unmarked_and_retry_regenerates(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "retry.mp4"
            create_test_video(
                source,
                pattern="testsrc2",
                duration_seconds=1.0,
                tools=self.tools,
            )
            real_probe = ingest_module.probe_video

            def fail_proxy_probe(path, tools):
                if Path(path).name == "proxy.mp4":
                    raise MediaToolError("proxy verification failed")
                return real_probe(path, tools)

            with patch(
                "vj_engine.ingest.probe_video",
                side_effect=fail_proxy_probe,
            ):
                failed = ingest_files(
                    [source],
                    IngestOptions(data_dir=data_dir),
                )[0]

            with database_session(data_dir / "library.sqlite3") as connection:
                failed_row = connection.execute(
                    "SELECT metadata_json FROM assets WHERE id = ?",
                    (failed.asset_id,),
                ).fetchone()

            failed_metadata = json.loads(failed_row["metadata_json"])
            self.assertEqual(failed.status, "error")
            self.assertNotIn("proxy_frame_rate", failed_metadata)
            self.assertNotIn("proxy_frame_rate_mode", failed_metadata)
            self.assertNotIn("proxy_sha256", failed_metadata)

            real_transcode = ingest_module.transcode_proxy
            with patch(
                "vj_engine.ingest.transcode_proxy",
                wraps=real_transcode,
            ) as transcode:
                retried = ingest_files(
                    [source],
                    IngestOptions(data_dir=data_dir),
                )[0]

            with database_session(data_dir / "library.sqlite3") as connection:
                retried_row = connection.execute(
                    "SELECT metadata_json FROM assets WHERE id = ?",
                    (retried.asset_id,),
                ).fetchone()

            retried_metadata = json.loads(retried_row["metadata_json"])
            self.assertEqual(retried.status, "ready")
            self.assertEqual(transcode.call_count, 1)
            self.assertEqual(retried_metadata["proxy_frame_rate_mode"], "cfr")
            self.assertRegex(retried_metadata["proxy_sha256"], r"^[a-f0-9]{64}$")

    def test_segments_prioritize_scene_cut_anchors(self) -> None:
        segments = build_segments(
            34.0,
            [10.0],
            VideoStats(brightness=0.4, motion=0.12),
        )
        score_by_start = {
            segment["start_seconds"]: segment["score"]
            for segment in segments
        }

        self.assertGreater(score_by_start[10.0], score_by_start[18.0])
        self.assertGreater(score_by_start[0.0], score_by_start[18.0])
        self.assertTrue(
            next(
                segment
                for segment in segments
                if segment["start_seconds"] == 10.0
            )["metadata"]["scene_anchor"]
        )

    def test_provider_ingest_rejects_media_below_minimum_resolution(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "small.mp4"
            create_test_video(source, pattern="testsrc2", duration_seconds=1.0, tools=self.tools)

            results = ingest_files(
                [source],
                IngestOptions(
                    data_dir=data_dir,
                    provider_id="youtube",
                    min_width=1920,
                    min_height=1080,
                ),
            )

            self.assertEqual(results[0].status, "error")
            self.assertIn("below minimum 1920x1080", results[0].error_message or "")

    def test_upload_provider_ingest_keeps_provider_provenance(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "phone-upload.mp4"
            create_test_video(source, pattern="testsrc2", duration_seconds=1.0, tools=self.tools)

            result = ingest_files(
                [source],
                IngestOptions(
                    data_dir=data_dir,
                    provider_id=UPLOADS_PROVIDER_ID,
                    source_url="upload://session/file",
                ),
            )[0]

            self.assertEqual(result.status, "ready")
            self.assertEqual(result.provider_id, UPLOADS_PROVIDER_ID)

            with database_session(data_dir / "library.sqlite3") as connection:
                row = connection.execute(
                    "SELECT provider_id FROM assets WHERE id = ?",
                    (result.asset_id,),
                ).fetchone()

            self.assertEqual(row["provider_id"], UPLOADS_PROVIDER_ID)

    def test_ai_ingest_uses_source_metadata_title(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "generated.mp4"
            create_test_video(source, pattern="testsrc2", duration_seconds=1.0, tools=self.tools)

            result = ingest_files(
                [source],
                IngestOptions(
                    data_dir=data_dir,
                    provider_id=AI_GOOGLE_PROVIDER_ID,
                    source_url="ai-google://job",
                    source_metadata={
                        "title": "AI Techno - Runtime Smoke",
                        "preset_id": "techno",
                        "track_links": [
                            {
                                "canonicalTrackId": "spotify:track:runtime",
                                "trackIds": ["spotify:track:runtime"],
                                "bpm": 132,
                                "title": "Runtime Smoke Track",
                            }
                        ],
                        "track_context": {
                            "bpm": 132,
                            "title": "Runtime Smoke Track",
                            "trackId": "spotify:track:runtime",
                        },
                    },
                ),
            )[0]

            self.assertEqual(result.status, "ready")
            self.assertEqual(result.provider_id, AI_GOOGLE_PROVIDER_ID)

            with database_session(data_dir / "library.sqlite3") as connection:
                row = connection.execute(
                    "SELECT title, metadata_json FROM assets WHERE id = ?",
                    (result.asset_id,),
                ).fetchone()
                link = connection.execute(
                    """
                    SELECT links.canonical_track_id, asset_id, source, context_json,
                           identifiers.provider, identifiers.identifier_type
                    FROM visual_asset_links AS links
                    JOIN track_identifiers AS identifiers
                      ON identifiers.canonical_track_id = links.canonical_track_id
                    WHERE identifiers.value = ?
                    """,
                    ("spotify:track:runtime",),
                ).fetchone()

            self.assertEqual(row["title"], "AI Techno - Runtime Smoke")
            metadata = json.loads(row["metadata_json"])
            self.assertEqual(metadata["provider"]["metadata"]["preset_id"], "techno")
            self.assertEqual(link["asset_id"], result.asset_id)
            self.assertEqual(link["source"], "ai-google")
            self.assertEqual(json.loads(link["context_json"])["bpm"], 132)
            self.assertTrue(link["canonical_track_id"].startswith("provisional:"))
            self.assertFalse(link["canonical_track_id"].startswith("legacy:"))
            self.assertEqual(link["provider"], "external")
            self.assertEqual(link["identifier_type"], "source-id")

    def test_provider_ingest_rejects_static_media_but_allows_montage(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            static = root / "static.mp4"
            montage = root / "montage.mp4"
            create_test_video(
                static,
                pattern="smptebars",
                duration_seconds=1.2,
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
                    (
                        "color=c=black:s=320x180:d=0.8[v0];"
                        "color=c=white:s=320x180:d=0.8[v1];"
                        "[v0][v1]concat=n=2:v=1:a=0,format=yuv420p"
                    ),
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    str(montage),
                ],
                timeout_seconds=60,
            )

            static_result = ingest_files(
                [static],
                IngestOptions(
                    data_dir=data_dir,
                    provider_id="youtube",
                    min_motion=0.05,
                    min_scene_cuts=1,
                ),
            )[0]
            montage_result = ingest_files(
                [montage],
                IngestOptions(
                    data_dir=data_dir,
                    provider_id="youtube",
                    min_motion=0.9,
                    min_scene_cuts=1,
                ),
            )[0]

            self.assertEqual(static_result.status, "error")
            self.assertIn(
                "live-action minimum",
                static_result.error_message or "",
            )
            self.assertEqual(montage_result.status, "ready")

    def test_invalid_media_is_marked_error_without_crashing_batch(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            valid = root / "valid.mp4"
            invalid = root / "invalid.mp4"
            create_test_video(valid, pattern="testsrc2", duration_seconds=1.0, tools=self.tools)
            invalid.write_bytes(b"this is not a valid mp4")

            results = ingest_files([valid, invalid], IngestOptions(data_dir=data_dir))

            self.assertEqual(results[0].status, "ready")
            self.assertEqual(results[1].status, "error")
            self.assertIsNotNone(results[1].error_message)

            with database_session(data_dir / "library.sqlite3") as connection:
                error_count = scalar(
                    connection,
                    "SELECT COUNT(*) FROM assets WHERE status = 'error'",
                )
                error_jobs = scalar(
                    connection,
                    "SELECT COUNT(*) FROM jobs WHERE status = 'error'",
                )

            self.assertEqual(error_count, 1)
            self.assertEqual(error_jobs, 1)

    def test_scene_cut_detection_finds_hard_visual_changes(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            source = Path(temporary_directory) / "scene-change.mp4"
            run_command(
                [
                    str(self.tools.ffmpeg),
                    "-hide_banner",
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    (
                        "color=c=black:s=320x180:d=0.8[v0];"
                        "color=c=white:s=320x180:d=0.8[v1];"
                        "[v0][v1]concat=n=2:v=1:a=0,format=yuv420p"
                    ),
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    str(source),
                ],
                timeout_seconds=60,
            )

            metadata = probe_video(source, self.tools)
            scene_times = detect_scene_cuts(source, metadata.duration_seconds, self.tools)

            self.assertGreaterEqual(len(scene_times), 1)

    def test_long_scene_cut_detection_decodes_keyframes_only(self) -> None:
        completed = CompletedProcess(
            args=[],
            returncode=0,
            stdout="",
            stderr="frame pts_time:12.5 ",
        )

        with patch("vj_engine.media_tools.run_command", return_value=completed) as run:
            scene_times = detect_scene_cuts(Path("long-party.mp4"), 90, self.tools)

        command = run.call_args.args[0]
        self.assertIn("-skip_frame", command)
        self.assertIn("nokey", command)
        self.assertNotIn("fps=4", command[command.index("-filter:v") + 1])
        self.assertEqual(scene_times, [12.5])

    def test_ingest_smoke_exercises_real_toolchain(self) -> None:
        payload = run_ingest_smoke()

        self.assertEqual(payload["ok"], True)
        self.assertEqual(payload["asset_count"], 3)
        self.assertEqual(payload["ready_count"], 2)
        self.assertEqual(payload["error_count"], 1)
        self.assertGreaterEqual(payload["segment_count"], 2)
        self.assertTrue(payload["tools"]["ffmpeg"]["native_homebrew"])


if __name__ == "__main__":
    unittest.main()
