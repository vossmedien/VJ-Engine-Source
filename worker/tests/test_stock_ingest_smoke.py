from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from vj_engine.database import PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID, database_session
from vj_engine.ingest import IngestResult
from vj_engine.providers import ProviderCandidate
from vj_engine.stock_ingest_smoke import (
    StockIngestSmokeOptions,
    live_stock_ingest_smoke_report,
)


class StockIngestSmokeTests(unittest.TestCase):
    def test_report_requires_ready_assets_from_each_stock_provider(self) -> None:
        env = {
            **os.environ,
            "PEXELS_API_KEY": "secret-pexels",
            "PIXABAY_API_KEY": "secret-pixabay",
        }

        with tempfile.TemporaryDirectory() as temporary_directory:
            with patch.dict(os.environ, env, clear=True):
                report = live_stock_ingest_smoke_report(
                    Path(temporary_directory),
                    StockIngestSmokeOptions(),
                    providers={
                        PEXELS_PROVIDER_ID: ReadyStockProvider(PEXELS_PROVIDER_ID),
                        PIXABAY_PROVIDER_ID: ReadyStockProvider(PIXABAY_PROVIDER_ID),
                    },
                )

        self.assertTrue(report["ok"])
        self.assertEqual(
            report["readyProviderIds"],
            [PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID],
        )
        self.assertEqual(len(report["providers"]), 2)

        for provider in report["providers"]:
            self.assertTrue(provider["ok"])
            self.assertEqual(provider["readyAssetCount"], 1)
            self.assertEqual(provider["summary"]["downloads_attempted"], 1)
            self.assertEqual(provider["readyAssets"][0]["width"], 1920)
            self.assertGreaterEqual(provider["readyAssets"][0]["motion"], 0.12)

        payload = json.dumps(report, sort_keys=True)
        self.assertIn("PEXELS_API_KEY", payload)
        self.assertIn("PIXABAY_API_KEY", payload)
        self.assertNotIn("secret-pexels", payload)
        self.assertNotIn("secret-pixabay", payload)

    def test_report_marks_missing_stock_credentials_without_network(self) -> None:
        env = {
            key: value
            for key, value in os.environ.items()
            if key not in {"PEXELS_API_KEY", "PIXABAY_API_KEY", "PEXABAY_API_KEY"}
        }

        with patch.dict(os.environ, env, clear=True):
            report = live_stock_ingest_smoke_report()

        self.assertFalse(report["ok"])
        self.assertEqual(report["readyProviderIds"], [])

        statuses = {
            provider["id"]: provider["status"]
            for provider in report["providers"]
        }
        self.assertEqual(statuses[PEXELS_PROVIDER_ID], "missing-credentials")
        self.assertEqual(statuses[PIXABAY_PROVIDER_ID], "missing-credentials")


class ReadyStockProvider:
    enabled = True
    priority = 100

    def __init__(self, provider_id: str) -> None:
        self.provider_id = provider_id

    def search(self, query: str, limit: int = 8) -> list[ProviderCandidate]:
        return [
            ProviderCandidate(
                provider_id=self.provider_id,
                external_id=f"{self.provider_id}-ready",
                title=f"{self.provider_id} people dancing party crowd",
                url=f"https://example.test/{self.provider_id}/ready",
                duration_seconds=24,
                raw={
                    "tags": "people, dancing, party, crowd",
                    "description": "people dancing at a nightclub",
                    "provider_page": f"https://example.test/{self.provider_id}/ready",
                },
            )
        ][:limit]

    def download_candidate(
        self,
        candidate: ProviderCandidate,
        data_dir: Path | None = None,
    ) -> IngestResult:
        assert data_dir is not None
        asset_id = f"asset_{self.provider_id}_ready"
        metadata = {
            "provider": {
                "id": self.provider_id,
                "metadata": {
                    **candidate.raw,
                    "external_id": candidate.external_id,
                    "title": candidate.title,
                },
            }
        }

        with database_session(data_dir / "library.sqlite3") as connection:
            connection.execute(
                """
                INSERT INTO assets (
                  id, source_hash, source_path, provider_id, title, status,
                  duration_seconds, width, height, fps, motion, score,
                  quality_score, metadata_json
                )
                VALUES (?, ?, ?, ?, ?, 'ready', 24, 1920, 1080, 30, 0.12,
                        0.8, 0.8, ?)
                """,
                (
                    asset_id,
                    f"hash_{self.provider_id}_ready",
                    f"/tmp/{asset_id}.mp4",
                    self.provider_id,
                    candidate.title,
                    json.dumps(metadata, sort_keys=True),
                ),
            )

        return IngestResult(
            asset_id=asset_id,
            provider_id=self.provider_id,
            source_path=f"/tmp/{asset_id}.mp4",
            source_url=candidate.url,
            status="ready",
            deduped=False,
            proxy_path=None,
            poster_path=None,
            thumbnail_path=None,
            duration_seconds=24,
            width=1920,
            height=1080,
            score=0.8,
        )


if __name__ == "__main__":
    unittest.main()
