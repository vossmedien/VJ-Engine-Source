from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from vj_engine.database import PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID, database_session
from vj_engine.ingest import create_test_video
from vj_engine.media_tools import resolve_media_tools
from vj_engine.providers.stock import (
    PEXELS_VIDEO_SEARCH_URL,
    PIXABAY_VIDEO_SEARCH_URL,
    ProviderError,
    PexelsProvider,
    PixabayProvider,
    StockProviderConfig,
    UrllibStockHttpClient,
    stock_page,
)


class StockProviderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tools = resolve_media_tools()

    def test_pexels_provider_searches_video_endpoint_and_downloads_candidate(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source = root / "source.mp4"
            data_dir = root / "data"
            create_test_video(source, pattern="testsrc2", duration_seconds=1.2, tools=self.tools)
            http = FakeStockHttpClient(
                source=source,
                payload={
                    "videos": [
                        {
                            "id": 1448735,
                            "url": (
                                "https://www.pexels.com/video/"
                                "group-of-people-dancing-in-a-nightclub-1448735/"
                            ),
                            "duration": 12,
                            "width": 1920,
                            "height": 1080,
                            "user": {"name": "Pexels Creator"},
                            "video_files": [
                                {
                                    "id": 1,
                                    "quality": "hd",
                                    "file_type": "video/mp4",
                                    "width": 3840,
                                    "height": 2160,
                                    "link": "https://cdn.example/large.mp4",
                                },
                                {
                                    "id": 2,
                                    "quality": "hd",
                                    "file_type": "video/mp4",
                                    "width": 1920,
                                    "height": 1080,
                                    "link": "https://cdn.example/full-hd.mp4",
                                },
                                {
                                    "id": 3,
                                    "quality": "sd",
                                    "file_type": "video/mp4",
                                    "width": 1280,
                                    "height": 720,
                                    "link": "https://cdn.example/medium.mp4",
                                },
                            ],
                            "video_pictures": [
                                {"picture": "https://static.example/poster.jpg"}
                            ],
                        }
                    ]
                },
            )
            provider = PexelsProvider(
                StockProviderConfig(
                    api_key="test-pexels-key",
                    api_key_env="PEXELS_API_KEY",
                    min_delay_seconds=0,
                ),
                http_client=http,
            )

            candidates = provider.search("techno laser", limit=4)
            result = provider.download_candidate(candidates[0], data_dir)

            self.assertEqual(http.requests[0]["url"], PEXELS_VIDEO_SEARCH_URL)
            self.assertEqual(http.requests[0]["headers"]["Authorization"], "test-pexels-key")
            self.assertEqual(http.requests[0]["params"]["orientation"], "landscape")
            self.assertEqual(http.requests[0]["params"]["page"], 1)
            self.assertEqual(http.requests[0]["params"]["size"], "large")
            self.assertEqual(candidates[0].provider_id, PEXELS_PROVIDER_ID)
            self.assertEqual(candidates[0].raw["download_url"], "https://cdn.example/full-hd.mp4")
            self.assertEqual(result.status, "ready")

            with database_session(data_dir / "library.sqlite3") as connection:
                download_row = connection.execute(
                    "SELECT provider_id, status FROM downloads WHERE provider_id = ?",
                    (PEXELS_PROVIDER_ID,),
                ).fetchone()
                asset_row = connection.execute(
                    "SELECT title FROM assets WHERE provider_id = ?",
                    (PEXELS_PROVIDER_ID,),
                ).fetchone()

            self.assertIsNotNone(download_row)
            self.assertEqual(download_row["status"], "ingested")
            self.assertEqual(
                asset_row["title"],
                "Pexels group of people dancing in a nightclub by Pexels Creator",
            )
            self.assertEqual(
                candidates[0].raw["description"],
                "group of people dancing in a nightclub",
            )

    def test_pixabay_provider_searches_video_endpoint_with_safe_defaults(self) -> None:
        source = Path(__file__)
        http = FakeStockHttpClient(
            source=source,
            payload={
                "hits": [
                    {
                        "id": 125,
                        "pageURL": "https://pixabay.com/videos/id-125/",
                        "tags": "laser, tunnel, rave",
                        "duration": 8,
                        "views": 42,
                        "user": "Pixabay Creator",
                        "videos": {
                            "large": {
                                "url": "https://cdn.example/large.mp4",
                                "width": 1920,
                                "height": 1080,
                                "size": 456,
                                "thumbnail": "https://cdn.example/large.jpg",
                            },
                            "medium": {
                                "url": "https://cdn.example/medium.mp4",
                                "width": 1280,
                                "height": 720,
                                "size": 123,
                                "thumbnail": "https://cdn.example/medium.jpg",
                            }
                        },
                    }
                ]
            },
        )
        provider = PixabayProvider(
            StockProviderConfig(
                api_key="test-pixabay-key",
                api_key_env="PIXABAY_API_KEY",
                min_delay_seconds=0,
            ),
            http_client=http,
        )

        candidates = provider.search("laser tunnel", limit=1)

        self.assertEqual(http.requests[0]["url"], PIXABAY_VIDEO_SEARCH_URL)
        self.assertEqual(http.requests[0]["params"]["key"], "test-pixabay-key")
        self.assertEqual(http.requests[0]["params"]["safesearch"], "true")
        self.assertEqual(http.requests[0]["params"]["min_width"], 1920)
        self.assertEqual(http.requests[0]["params"]["min_height"], 1080)
        self.assertEqual(http.requests[0]["params"]["page"], 1)
        self.assertEqual(candidates[0].provider_id, PIXABAY_PROVIDER_ID)
        self.assertEqual(
            candidates[0].raw["download_url"],
            "https://cdn.example/large.mp4",
        )

    def test_stock_provider_uses_configured_search_page(self) -> None:
        pexels_http = FakeStockHttpClient(
            source=Path(__file__),
            payload={"videos": []},
        )
        pixabay_http = FakeStockHttpClient(
            source=Path(__file__),
            payload={"hits": []},
        )
        pexels = PexelsProvider(
            StockProviderConfig(api_key="pexels", min_delay_seconds=0, page=26),
            http_client=pexels_http,
        )
        pixabay = PixabayProvider(
            StockProviderConfig(api_key="pixabay", min_delay_seconds=0, page=26),
            http_client=pixabay_http,
        )

        self.assertEqual(pexels.search("rave", limit=4), [])
        self.assertEqual(pixabay.search("rave", limit=4), [])

        self.assertEqual(pexels_http.requests[0]["params"]["page"], 26)
        self.assertEqual(pixabay_http.requests[0]["params"]["page"], 26)

    def test_pexels_prefers_direct_play_60_fps_rendition(self) -> None:
        http = FakeStockHttpClient(
            source=Path(__file__),
            payload={
                "videos": [
                    {
                        "id": 60,
                        "url": "https://www.pexels.com/video/60/",
                        "video_files": [
                            {
                                "id": 1,
                                "file_type": "video/mp4",
                                "width": 1920,
                                "height": 1080,
                                "fps": 25,
                                "link": "https://cdn.example/25.mp4",
                            },
                            {
                                "id": 2,
                                "file_type": "video/mp4",
                                "width": 3840,
                                "height": 2160,
                                "fps": 60,
                                "link": "https://cdn.example/4k-60.mp4",
                            },
                            {
                                "id": 3,
                                "file_type": "video/mp4",
                                "width": 1920,
                                "height": 1080,
                                "fps": 60,
                                "link": "https://cdn.example/1080p-60.mp4",
                            },
                        ],
                    }
                ]
            },
        )
        provider = PexelsProvider(
            StockProviderConfig(api_key="pexels", min_delay_seconds=0),
            http_client=http,
        )

        candidates = provider.search("techno dance", limit=1)

        self.assertEqual(
            candidates[0].raw["download_url"],
            "https://cdn.example/1080p-60.mp4",
        )
        self.assertEqual(candidates[0].raw["file"]["fps"], 60)

    def test_stock_search_page_is_bounded_without_repeating_page_25(self) -> None:
        self.assertEqual(stock_page(26), 26)
        self.assertEqual(stock_page(100), 100)
        self.assertEqual(stock_page(101), 100)

    def test_pixabay_skips_pages_beyond_its_accessible_result_window(self) -> None:
        http = FakeStockHttpClient(source=Path(__file__), payload={"hits": []})
        provider = PixabayProvider(
            StockProviderConfig(
                api_key="pixabay",
                min_delay_seconds=0,
                page=26,
            ),
            http_client=http,
        )

        self.assertEqual(provider.search("people dancing", limit=80), [])
        self.assertEqual(http.requests, [])

    def test_stock_search_filters_sub_full_hd_or_non_video_renditions(self) -> None:
        pexels_http = FakeStockHttpClient(
            source=Path(__file__),
            payload={
                "videos": [
                    {
                        "id": 42,
                        "url": "https://www.pexels.com/video/42/",
                        "video_files": [
                            {
                                "id": 1,
                                "file_type": "image/jpeg",
                                "width": 3840,
                                "height": 2160,
                                "link": "https://cdn.example/still.jpg",
                            },
                            {
                                "id": 2,
                                "file_type": "video/mp4",
                                "width": 1280,
                                "height": 720,
                                "link": "https://cdn.example/small.mp4",
                            },
                        ],
                    }
                ]
            },
        )
        pixabay_http = FakeStockHttpClient(
            source=Path(__file__),
            payload={
                "hits": [
                    {
                        "id": 43,
                        "pageURL": "https://pixabay.com/videos/id-43/",
                        "videos": {
                            "medium": {
                                "url": "https://cdn.example/small.mp4",
                                "width": 1280,
                                "height": 720,
                            }
                        },
                    }
                ]
            },
        )
        pexels = PexelsProvider(
            StockProviderConfig(api_key="pexels", min_delay_seconds=0),
            http_client=pexels_http,
        )
        pixabay = PixabayProvider(
            StockProviderConfig(api_key="pixabay", min_delay_seconds=0),
            http_client=pixabay_http,
        )

        self.assertEqual(pexels.search("rave", limit=4), [])
        self.assertEqual(pixabay.search("rave", limit=4), [])

    def test_disabled_stock_provider_does_not_require_api_key(self) -> None:
        provider = PexelsProvider(StockProviderConfig(enabled=False))

        self.assertEqual(provider.search("anything"), [])

    def test_pixabay_provider_accepts_pexabay_env_alias(self) -> None:
        http = FakeStockHttpClient(source=Path(__file__), payload={"hits": []})
        provider = PixabayProvider(
            StockProviderConfig(
                api_key_env="PIXABAY_API_KEY",
                api_key_env_aliases=("PEXABAY_API_KEY",),
                min_delay_seconds=0,
            ),
            http_client=http,
        )
        env = {
            key: value
            for key, value in os.environ.items()
            if key not in {"PIXABAY_API_KEY", "PEXABAY_API_KEY"}
        }
        env["PEXABAY_API_KEY"] = "alias-key"

        with patch.dict(os.environ, env, clear=True):
            self.assertEqual(provider.search("laser tunnel", limit=1), [])

        self.assertEqual(http.requests[0]["params"]["key"], "alias-key")

    def test_pixabay_party_query_uses_ready_yield_search_terms(self) -> None:
        http = FakeStockHttpClient(source=Path(__file__), payload={"hits": []})
        provider = PixabayProvider(
            StockProviderConfig(api_key="pixabay", min_delay_seconds=0),
            http_client=http,
        )

        self.assertEqual(
            provider.search("people dancing in nightclub footage", limit=4),
            [],
        )

        self.assertEqual(
            http.requests[0]["params"]["q"],
            "dance celebrate people dancing footage",
        )

    def test_urllib_stock_download_enforces_total_timeout(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            destination = Path(temporary_directory) / "download.mp4"

            with (
                patch(
                    "vj_engine.providers.stock.urlopen",
                    return_value=FakeSlowResponse(),
                ),
                patch(
                    "vj_engine.providers.stock.time.monotonic",
                    side_effect=[0.0, 0.1, 2.0],
                ),
            ):
                with self.assertRaisesRegex(ProviderError, "total timeout"):
                    UrllibStockHttpClient().download(
                        "https://cdn.example/slow.mp4",
                        destination,
                        headers={},
                        timeout_seconds=1,
                    )

            self.assertFalse(destination.exists())


class FakeStockHttpClient:
    def __init__(self, *, source: Path, payload: dict) -> None:
        self.source = source
        self.payload = payload
        self.requests: list[dict] = []
        self.downloads: list[dict] = []

    def get_json(self, url, *, params, headers, timeout_seconds):
        self.requests.append(
            {
                "url": url,
                "params": params,
                "headers": headers,
                "timeout_seconds": timeout_seconds,
            }
        )
        return self.payload

    def download(self, url, destination, *, headers, timeout_seconds):
        self.downloads.append(
            {
                "url": url,
                "destination": destination,
                "headers": headers,
                "timeout_seconds": timeout_seconds,
            }
        )
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(self.source.read_bytes())


class FakeSlowResponse:
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def read(self, length):
        return b"x" * min(length, 8)


if __name__ == "__main__":
    unittest.main()
