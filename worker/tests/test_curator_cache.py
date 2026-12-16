from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from vj_engine.curator import Curator, CuratorConfig
from vj_engine.curator_cache import enforce_cache_quota
from vj_engine.database import LOCAL_PROVIDER_ID
from vj_engine.providers import ProviderCandidate


class CuratorCacheTests(unittest.TestCase):
    def test_quota_prunes_downloads_but_keeps_asset_cache(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            cache_root = Path(temporary_directory) / "cache"
            downloads = cache_root / "downloads/provider/one"
            assets = cache_root / "assets/asset_one"
            downloads.mkdir(parents=True)
            assets.mkdir(parents=True)
            old_file = downloads / "old.bin"
            new_file = downloads / "new.bin"
            asset_file = assets / "proxy.mp4"
            old_file.write_bytes(b"a" * 16)
            new_file.write_bytes(b"b" * 16)
            asset_file.write_bytes(b"c" * 16)
            os.utime(old_file, (1, 1))
            os.utime(new_file, (2, 2))

            result = enforce_cache_quota(cache_root, max_bytes=16)

            self.assertEqual(result["remaining_bytes"], 16)
            self.assertFalse(old_file.exists())
            self.assertTrue(new_file.exists())
            self.assertTrue(asset_file.exists())

    def test_curator_enforces_quota_after_each_download_attempt(self) -> None:
        provider = FailingProvider()
        config = CuratorConfig(
            cache_quota_mb=64,
            max_downloads=1,
            per_query_limit=1,
            style="real club crowd dancing footage",
            target_count=1,
        )

        with tempfile.TemporaryDirectory() as temporary_directory, patch(
            "vj_engine.curator.enforce_cache_quota",
            wraps=enforce_cache_quota,
        ) as quota_guard:
            summary = Curator([provider], config).run(Path(temporary_directory))

        self.assertEqual(summary.downloads_attempted, 1)
        self.assertEqual(summary.status, "completed")
        self.assertGreaterEqual(quota_guard.call_count, 2)


class FailingProvider:
    provider_id = LOCAL_PROVIDER_ID
    priority = 100
    enabled = True

    def search(self, _query: str, limit: int = 8) -> list[ProviderCandidate]:
        return [
            ProviderCandidate(
                provider_id=self.provider_id,
                external_id="quota-failure",
                title="Real club crowd dancing footage",
                url="https://example.test/quota-failure.mp4",
                duration_seconds=90,
            )
        ][:limit]

    def download_candidate(
        self,
        _candidate: ProviderCandidate,
        _data_dir: Path | None = None,
    ) -> object:
        raise RuntimeError("download failed after writing quarantine data")


if __name__ == "__main__":
    unittest.main()
