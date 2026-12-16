from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from vj_engine.curator import Curator, CuratorConfig
from vj_engine.database import PEXELS_PROVIDER_ID, database_session
from vj_engine.ingest import IngestResult
from vj_engine.providers import ProviderCandidate


class CuratorStatusCountsTest(unittest.TestCase):
    def test_quality_filtered_download_is_not_counted_as_ready(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            summary = Curator(
                [ReadyThenQualityFilteredProvider()],
                CuratorConfig(
                    style="real dance floor crowd party footage",
                    target_count=1,
                    max_downloads=1,
                    per_query_limit=1,
                ),
            ).run(data_dir)

            self.assertEqual(summary.status, "completed")
            self.assertEqual(summary.downloads_attempted, 1)
            self.assertEqual(summary.ready_assets, 0)
            self.assertEqual(summary.ready_asset_ids, [])
            self.assertEqual(summary.quality_filtered, 1)
            self.assertEqual(summary.candidate_status_counts.get("ready", 0), 0)
            self.assertEqual(summary.candidate_status_counts["quality-filtered"], 1)

            with database_session(data_dir / "library.sqlite3") as connection:
                candidate = connection.execute(
                    """
                    SELECT status
                    FROM provider_candidates
                    WHERE provider_id = ? AND external_id = ?
                    """,
                    (PEXELS_PROVIDER_ID, "weak-stock"),
                ).fetchone()
                asset = connection.execute(
                    "SELECT status FROM assets WHERE id = ?",
                    ("asset_weak_stock",),
                ).fetchone()

            self.assertEqual(candidate["status"], "quality-filtered")
            self.assertEqual(asset["status"], "rejected")


class ReadyThenQualityFilteredProvider:
    enabled = True
    priority = 100
    provider_id = PEXELS_PROVIDER_ID

    def search(self, query: str, limit: int = 8) -> list[ProviderCandidate]:
        return [
            ProviderCandidate(
                provider_id=self.provider_id,
                external_id="weak-stock",
                title="Real club crowd dancing footage",
                url="https://www.pexels.com/video/weak-stock/",
                duration_seconds=45,
                raw={
                    "external_id": "weak-stock",
                    "tags": "people crowd party",
                    "url": "https://www.pexels.com/video/weak-stock/",
                },
            )
        ]

    def download_candidate(
        self,
        candidate: ProviderCandidate,
        data_dir: Path | None = None,
    ) -> IngestResult:
        assert data_dir is not None
        metadata = {
            "provider": {
                "metadata": {
                    **candidate.raw,
                    "external_id": candidate.external_id,
                    "title": candidate.title,
                }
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
                VALUES (?, ?, ?, ?, ?, 'ready', 45, 1920, 1080, 30, 0.01,
                        0.5, 0.5, ?)
                """,
                (
                    "asset_weak_stock",
                    "hash_weak_stock",
                    "/tmp/weak-stock.mp4",
                    self.provider_id,
                    candidate.title,
                    json.dumps(metadata, sort_keys=True),
                ),
            )

        return IngestResult(
            asset_id="asset_weak_stock",
            provider_id=self.provider_id,
            source_path="/tmp/weak-stock.mp4",
            source_url=candidate.url,
            status="ready",
            deduped=False,
            proxy_path=None,
            poster_path=None,
            thumbnail_path=None,
            duration_seconds=45,
            width=1920,
            height=1080,
            score=0.5,
        )


if __name__ == "__main__":
    unittest.main()
