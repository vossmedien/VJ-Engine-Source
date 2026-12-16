from __future__ import annotations

import json
import os
import signal
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from vj_engine.database import YOUTUBE_PROVIDER_ID, database_session
from vj_engine.ingest import create_test_video
from vj_engine.media_tools import resolve_media_tools
from vj_engine.party_quality import candidate_fails_party_quality
from vj_engine.providers import (
    ProviderBlocklist,
    ProviderCandidate,
    ProviderDownload,
    ProviderError,
)
from vj_engine.providers.youtube import (
    YOUTUBE_DOWNLOAD_FORMAT,
    YtDlpClient,
    YouTubeProvider,
    YouTubeProviderConfig,
    add_provider_blocklist_entry,
    candidate_from_ytdlp,
    canonicalize_youtube_url,
    download_id_for_url,
    plan_visual_queries,
    provider_blocklist_from_database,
    youtube_config_from_environment,
    youtube_provider_smoke,
)
from vj_engine.query_planner import candidate_has_negative_keyword


TEST_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"


class YouTubeProviderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tools = resolve_media_tools()

    def test_canonicalize_youtube_urls_and_rejects_unknown_hosts(self) -> None:
        self.assertEqual(
            canonicalize_youtube_url("https://youtu.be/dQw4w9WgXcQ"),
            TEST_URL,
        )
        self.assertEqual(
            canonicalize_youtube_url("https://www.youtube.com/shorts/dQw4w9WgXcQ"),
            TEST_URL,
        )

        with self.assertRaises(Exception):
            canonicalize_youtube_url("https://example.com/watch?v=dQw4w9WgXcQ")

        with self.assertRaises(Exception):
            canonicalize_youtube_url("file:///tmp/video.mp4")

    def test_query_planner_and_blocklist_filter_candidates(self) -> None:
        queries = plan_visual_queries("minimal")
        self.assertTrue(any("minimal" in query for query in queries))
        self.assertFalse(any("stock" in query.lower() for query in queries))

        client = FakeYouTubeClient(self.tools)
        provider = YouTubeProvider(
            client=client,
            blocklist=ProviderBlocklist(keywords=frozenset({"blocked"})),
        )
        results = provider.search("techno visuals", limit=3)

        self.assertEqual(len(results), 1)
        self.assertEqual(results[0].external_id, "dQw4w9WgXcQ")

    def test_rejects_active_live_streams_before_download(self) -> None:
        provider = YouTubeProvider(client=ActiveLiveYouTubeClient())

        self.assertEqual(provider.search("club crowd", limit=1), [])
        with self.assertRaises(ProviderError) as raised:
            provider.probe(TEST_URL)

        self.assertIn("active live stream", str(raised.exception))

    def test_ytdlp_candidate_preserves_live_status_for_filtering(self) -> None:
        active = candidate_from_ytdlp({
            "id": "livestream01",
            "is_live": True,
            "live_status": "is_live",
            "title": "Nightclub live stream",
        })
        completed = candidate_from_ytdlp({
            "id": "waslive0001",
            "is_live": False,
            "live_status": "was_live",
            "title": "Archived nightclub crowd footage",
        })

        self.assertIs(active.raw["is_live"], True)
        self.assertEqual(active.raw["live_status"], "is_live")
        self.assertEqual(completed.raw["live_status"], "was_live")

    def test_youtube_curation_rejects_music_video_noise(self) -> None:
        rejected_titles = [
            "Pitbull - Hotel Room Service (Official Video)",
            "Kiesza - Hideaway (Official Video)",
            "One Two Three Four Chennai Express Full Video Song",
            "Laser Room Dance Scene | SONIC THE HEDGEHOG 3 Movie CLIP HD",
            "Ashley & Ola dance the Salsa | Strictly Come Dancing - BBC",
            "Crowd Cheers after Child Makes Goal",
            "Bon Jovi fan breaks out dancing at a Celtics game",
            "Real Madrid players dancing",
            "Soccer team dancing in locker room celebration",
            "NBA players dance after the game",
            "Mads Mikkelsen dancing in ANOTHER ROUND",
            "WINX CLUB Live Action Fanmade Trailer",
            "DJs that Trolled the Crowd",
            "Guy looks out of place at a festival | CONTENTbible",
            "Gabber sesh with security guard at Defqon",
            "Dark Underground Techno | Progressive Dance Floor Tune - SOAKED",
            "Live Techno with Cristian Varela and the Roland MC-707 GROOVEBOX",
            "Freestyle Dance Moments but they get increasingly more hype",
            "\"Girls Night\" Teen Hip-Hop Large Group Dance",
            "Youth Flash Mob Dance Leaves Birmingham Crowd Speechless",
            "CrashFest x The Notorious IBE 2024 / HYPEST MOMENTS",
            "JABBAWOCKEEZ at Red Bull BC One 2022 WORLD FINAL NEW YORK",
            "World of Dance Championship Final 2024",
            "Adult Ballroom Dance Competition Finals",
            "Zumba Dance Routine in Studio",
            "Hip Hop Dance Class Beginner Tutorial",
            "Urban Dance Crew Official Performance Video",
            "Club Lighting Visual Loop 4K No Copyright",
            "Animated Background Loop for DJ Screens",
            "Watermarked Preview Stock Club Crowd Download",
            "LED Wall Stage Lighting Demo 4K",
            "Downtown Nightlife Walk POV 4K",
            "DJ Artwork Album Cover Visualizer",
            "Tito's Club in Goa is a must go Night Club | Free Entry for Ladies",
            "Muslim Style Techno Dance",
            "Tom Hiddleston Dancing to Rasputin",
            "DANCING QUEEN (ABBA)",
        ]
        accepted = ProviderCandidate(
            provider_id=YOUTUBE_PROVIDER_ID,
            external_id="partyclip01",
            title="Packed warehouse club crowd dancing footage",
            url="https://www.youtube.com/watch?v=partyclip01",
            channel="Archive Club Footage",
        )
        festival = ProviderCandidate(
            provider_id=YOUTUBE_PROVIDER_ID,
            external_id="festival001",
            title="Sasquatch music festival 2009 - Guy starts dance party",
            url="https://www.youtube.com/watch?v=festival001",
            channel="Festival Archive",
        )
        club_archive = ProviderCandidate(
            provider_id=YOUTUBE_PROVIDER_ID,
            external_id="club143001",
            title="KITTY CASH - BUMP & GRINDS @ CLUB 143 ECHOPLEX - 8.25.2016",
            url="https://www.youtube.com/watch?v=club143001",
            channel="Club Archive",
        )

        for title in rejected_titles:
            candidate = ProviderCandidate(
                provider_id=YOUTUBE_PROVIDER_ID,
                external_id="rejectclip1",
                title=title,
                url="https://www.youtube.com/watch?v=rejectclip1",
            )
            self.assertTrue(
                candidate_has_negative_keyword(candidate)
                or candidate_fails_party_quality(candidate),
                title,
            )

        self.assertFalse(candidate_has_negative_keyword(accepted))
        self.assertFalse(candidate_fails_party_quality(accepted))
        self.assertFalse(candidate_has_negative_keyword(festival))
        self.assertFalse(candidate_fails_party_quality(festival))
        self.assertFalse(candidate_has_negative_keyword(club_archive))
        self.assertFalse(candidate_fails_party_quality(club_archive))

    def test_download_format_prefers_full_hd_with_fallbacks(self) -> None:
        self.assertIn("height=1080", YOUTUBE_DOWNLOAD_FORMAT)
        self.assertIn("height<=1080", YOUTUBE_DOWNLOAD_FORMAT)
        self.assertNotIn("fps>=50", YOUTUBE_DOWNLOAD_FORMAT)
        self.assertIn("vcodec^=avc1", YOUTUBE_DOWNLOAD_FORMAT)
        self.assertNotIn("2160", YOUTUBE_DOWNLOAD_FORMAT)
        self.assertIn("bv*+ba", YOUTUBE_DOWNLOAD_FORMAT)
        self.assertTrue(YOUTUBE_DOWNLOAD_FORMAT.endswith("/best"))

    def test_ytdlp_timeout_kills_process_group(self) -> None:
        process = TimeoutProcess()
        client = YtDlpClient(
            executable=Path("/bin/echo"),
            config=YouTubeProviderConfig(min_delay_seconds=0, retries=0),
        )
        client.js_runtime = None

        with (
            patch("vj_engine.providers.youtube.subprocess.Popen", return_value=process),
            patch("vj_engine.providers.youtube.os.killpg") as killpg,
        ):
            with self.assertRaises(ProviderError) as raised:
                client._run(["--version"], timeout_seconds=1)

        self.assertIn("timed out", str(raised.exception))
        killpg.assert_called_once_with(process.pid, signal.SIGTERM)

    def test_ytdlp_request_args_include_optional_auth_configuration(self) -> None:
        client = YtDlpClient(
            executable=Path("/bin/echo"),
            config=YouTubeProviderConfig(
                cookies_file="~/youtube.cookies",
                cookies_from_browser="safari",
                extractor_args=("youtube:visitor_data=secret-visitor",),
                impersonate="chrome",
                min_delay_seconds=0,
                retries=0,
                sleep_requests_seconds=1.5,
            ),
        )
        client.js_runtime = None
        completed = subprocess.CompletedProcess(
            args=[],
            returncode=0,
            stdout=(
                '{"id":"dQw4w9WgXcQ","title":"Packed warehouse club crowd '
                f'dancing footage","webpage_url":"{TEST_URL}"}}\n'
            ),
            stderr="",
        )

        with patch(
            "vj_engine.providers.youtube.run_process_group_command",
            return_value=completed,
        ) as run_command:
            candidates = client.search("club crowd", 1)

        command = run_command.call_args.args[0]
        self.assertEqual(candidates[0].external_id, "dQw4w9WgXcQ")
        self.assertIn("--cookies", command)
        self.assertIn(str(Path("~/youtube.cookies").expanduser()), command)
        self.assertIn("--cookies-from-browser", command)
        self.assertIn("safari", command)
        self.assertIn("--extractor-args", command)
        self.assertIn("youtube:visitor_data=secret-visitor", command)
        self.assertIn("--impersonate", command)
        self.assertIn("chrome", command)
        self.assertIn("--sleep-requests", command)
        self.assertIn("1.5", command)

    def test_youtube_env_auth_config_is_secret_safe(self) -> None:
        env = {
            **os.environ,
            "VJ_ENGINE_YOUTUBE_COOKIES_FILE": "/tmp/private-youtube.cookies",
            "VJ_ENGINE_YOUTUBE_EXTRACTOR_ARGS": "youtube:player_client=web",
            "VJ_ENGINE_YOUTUBE_VISITOR_DATA": "secret-visitor-data",
        }

        with patch.dict(os.environ, env, clear=True):
            config = youtube_config_from_environment(YouTubeProviderConfig())

        self.assertEqual(config.cookies_file, "/tmp/private-youtube.cookies")
        self.assertIn("youtube:player_client=web", config.extractor_args)
        self.assertIn(
            "youtube:visitor_data=secret-visitor-data",
            config.extractor_args,
        )

    def test_ytdlp_errors_redact_optional_auth_values(self) -> None:
        client = YtDlpClient(
            executable=Path("/bin/echo"),
            config=YouTubeProviderConfig(
                cookies_file="/tmp/private-youtube.cookies",
                extractor_args=("youtube:visitor_data=secret-visitor",),
                min_delay_seconds=0,
                retries=0,
            ),
        )
        client.js_runtime = None
        completed = subprocess.CompletedProcess(
            args=[],
            returncode=1,
            stdout="",
            stderr=(
                "failed with /tmp/private-youtube.cookies and "
                "youtube:visitor_data=secret-visitor"
            ),
        )

        with patch(
            "vj_engine.providers.youtube.run_process_group_command",
            return_value=completed,
        ):
            with self.assertRaises(ProviderError) as raised:
                client._run(["--version"], timeout_seconds=1)

        message = str(raised.exception)
        self.assertIn("[youtube-secret]", message)
        self.assertNotIn("/tmp/private-youtube.cookies", message)
        self.assertNotIn("secret-visitor", message)

    def test_database_blocklist_round_trip(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "data" / "library.sqlite3"
            entry = add_provider_blocklist_entry(
                database_path,
                kind="keyword",
                value="Noisy Channel",
                reason="test",
            )
            blocklist = provider_blocklist_from_database(database_path)

            self.assertEqual(entry["value"], "noisy channel")
            self.assertTrue(
                blocklist.is_blocked(
                    ProviderCandidate(
                        provider_id=YOUTUBE_PROVIDER_ID,
                        external_id="dQw4w9WgXcQ",
                        title="Noisy Channel Visual",
                        url=TEST_URL,
                    )
                )
            )

    def test_download_and_ingest_records_provenance(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory) / "data"
            provider = YouTubeProvider(
                client=FakeYouTubeClient(self.tools),
                config=YouTubeProviderConfig(
                    min_width=0,
                    min_height=0,
                    min_motion=0,
                    min_scene_cuts=0,
                ),
            )
            download, result = provider.download_and_ingest(TEST_URL, data_dir=data_dir)

            self.assertEqual(download.provider_id, YOUTUBE_PROVIDER_ID)
            self.assertTrue(download.media_path.is_file())
            self.assertEqual(result.status, "ready")
            self.assertEqual(result.provider_id, YOUTUBE_PROVIDER_ID)
            self.assertEqual(result.source_url, TEST_URL)
            self.assertTrue(Path(result.proxy_path or "").is_file())

            with database_session(data_dir / "library.sqlite3") as connection:
                download_row = connection.execute(
                    """
                    SELECT status, asset_id, metadata_json
                    FROM downloads
                    WHERE source_url = ?
                    """,
                    (TEST_URL,),
                ).fetchone()
                asset_row = connection.execute(
                    "SELECT provider_id, metadata_json FROM assets WHERE id = ?",
                    (result.asset_id,),
                ).fetchone()

            self.assertIsNotNone(download_row)
            self.assertEqual(download_row["status"], "ingested")
            self.assertEqual(download_row["asset_id"], result.asset_id)
            self.assertEqual(asset_row["provider_id"], YOUTUBE_PROVIDER_ID)
            metadata = json.loads(asset_row["metadata_json"])
            self.assertEqual(metadata["provider"]["source_url"], TEST_URL)
            self.assertEqual(metadata["provider"]["metadata"]["id"], "dQw4w9WgXcQ")

    def test_download_error_is_recorded(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory) / "data"
            provider = YouTubeProvider(client=FailingYouTubeClient())

            with self.assertRaises(Exception):
                provider.download_and_ingest(TEST_URL, data_dir=data_dir)

            with database_session(data_dir / "library.sqlite3") as connection:
                download_row = connection.execute(
                    "SELECT status, error_message FROM downloads WHERE source_url = ?",
                    (TEST_URL,),
                ).fetchone()

            self.assertIsNotNone(download_row)
            self.assertEqual(download_row["status"], "error")
            self.assertIn("Private video", download_row["error_message"])

    def test_youtube_provider_smoke_checks_local_tool(self) -> None:
        payload = youtube_provider_smoke()

        self.assertEqual(payload["ok"], True)
        self.assertEqual(payload["canonical_url"], TEST_URL)
        self.assertTrue(payload["tool"]["yt_dlp"]["native_homebrew"])


class FakeYouTubeClient:
    def __init__(self, tools) -> None:
        self.tools = tools

    def version(self) -> str:
        return "fake-yt-dlp"

    def search(self, query: str, limit: int) -> list[ProviderCandidate]:
        return [
            self.probe_url(TEST_URL),
            ProviderCandidate(
                provider_id=YOUTUBE_PROVIDER_ID,
                external_id="aaaaaaaaaaa",
                title="Blocked Visual Loop",
                url="https://www.youtube.com/watch?v=aaaaaaaaaaa",
                channel="Blocked Channel",
            ),
            ProviderCandidate(
                provider_id=YOUTUBE_PROVIDER_ID,
                external_id="bbbbbbbbbbb",
                title="Club Crowd Free Stock Footage",
                url="https://www.youtube.com/watch?v=bbbbbbbbbbb",
                channel="Stock Channel",
            ),
        ][:limit]

    def probe_url(self, url: str) -> ProviderCandidate:
        return ProviderCandidate(
            provider_id=YOUTUBE_PROVIDER_ID,
            external_id="dQw4w9WgXcQ",
            title="Packed warehouse club crowd dancing footage",
            url=canonicalize_youtube_url(url),
            duration_seconds=2.0,
            channel="Archive Club Footage",
            channel_id="UC_test",
            raw={
                "id": "dQw4w9WgXcQ",
                "title": "Packed warehouse club crowd dancing footage",
            },
        )

    def download(self, url: str, quarantine_dir: Path) -> ProviderDownload:
        quarantine_dir.mkdir(parents=True, exist_ok=True)
        media_path = quarantine_dir / "source.mp4"
        info_json_path = quarantine_dir / "source.info.json"
        create_test_video(
            media_path,
            pattern="testsrc2",
            duration_seconds=1.5,
            tools=self.tools,
        )
        info_json_path.write_text(
            json.dumps({
                "id": "dQw4w9WgXcQ",
                "title": "Packed warehouse club crowd dancing footage",
            }),
            encoding="utf-8",
        )
        return ProviderDownload(
            provider_id=YOUTUBE_PROVIDER_ID,
            download_id=download_id_for_url(url),
            source_url=canonicalize_youtube_url(url),
            quarantine_path=quarantine_dir,
            media_path=media_path,
            info_json_path=info_json_path,
            metadata={
                "id": "dQw4w9WgXcQ",
                "title": "Packed warehouse club crowd dancing footage",
            },
        )


class FailingYouTubeClient(FakeYouTubeClient):
    def __init__(self) -> None:
        pass

    def probe_url(self, url: str) -> ProviderCandidate:
        raise ProviderError("Private video")


class ActiveLiveYouTubeClient:
    def version(self) -> str:
        return "fake-yt-dlp"

    def search(self, query: str, limit: int) -> list[ProviderCandidate]:
        return [self.probe_url(TEST_URL)][:limit]

    def probe_url(self, url: str) -> ProviderCandidate:
        return ProviderCandidate(
            provider_id=YOUTUBE_PROVIDER_ID,
            external_id="livestream01",
            title="Nightclub crowd live stream",
            url=canonicalize_youtube_url(url),
            raw={"is_live": True, "live_status": "is_live"},
        )


class TimeoutProcess:
    pid = 12345
    returncode: int | None = None

    def communicate(self, timeout: int | None = None) -> tuple[str, str]:
        raise subprocess.TimeoutExpired(cmd="fake-yt-dlp", timeout=timeout)

    def poll(self) -> int | None:
        return self.returncode

    def wait(self, timeout: int | None = None) -> int:
        self.returncode = -signal.SIGTERM
        return self.returncode


if __name__ == "__main__":
    unittest.main()
