from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from vj_engine.curator import (
    Curator,
    CuratorConfig,
    candidate_matches_duration,
)
from vj_engine.providers import ProviderCandidate


class CuratorProviderFairnessTests(unittest.TestCase):
    def test_multi_provider_batch_reserves_download_attempts_for_each_provider(
        self,
    ) -> None:
        providers = [
            FailingProvider("pexels", priority=80),
            FailingProvider("pixabay", priority=70),
            FailingProvider("youtube", priority=40),
        ]
        config = CuratorConfig(
            style="real dancer party crowd footage",
            target_count=100,
            max_downloads=9,
            per_query_limit=20,
            min_candidate_duration_seconds=5,
        )

        with tempfile.TemporaryDirectory() as temporary_directory:
            summary = Curator(providers, config).run(Path(temporary_directory))

        self.assertEqual(summary.downloads_attempted, 9)
        self.assertEqual(
            {provider.provider_id: len(provider.downloaded) for provider in providers},
            {"pexels": 3, "pixabay": 3, "youtube": 3},
        )
        self.assertGreater(
            summary.candidate_status_counts.get("provider-budget-deferred", 0),
            0,
        )

    def test_provider_download_cap_does_not_throttle_stock_providers(self) -> None:
        providers = [
            FailingProvider("pexels", priority=80),
            FailingProvider("pixabay", priority=70),
            FailingProvider("youtube", priority=40),
        ]
        config = CuratorConfig(
            style="real dancer party crowd footage",
            target_count=100,
            max_downloads=24,
            per_query_limit=20,
            min_candidate_duration_seconds=5,
            source_metadata={
                "autopilot_provider_download_limits": {"youtube": 2},
            },
        )

        with tempfile.TemporaryDirectory() as temporary_directory:
            summary = Curator(providers, config).run(Path(temporary_directory))

        self.assertEqual(summary.downloads_attempted, 18)
        self.assertEqual(
            {provider.provider_id: len(provider.downloaded) for provider in providers},
            {"pexels": 8, "pixabay": 8, "youtube": 2},
        )

    def test_provider_duration_cap_only_applies_to_that_provider(self) -> None:
        config = CuratorConfig(
            max_candidate_duration_seconds=900,
            source_metadata={
                "autopilot_provider_max_duration_seconds": {"youtube": 180},
            },
        )
        youtube = ProviderCandidate(
            provider_id="youtube",
            external_id="youtube-long",
            title="Real party crowd dancing footage",
            url="https://example.invalid/youtube-long",
            duration_seconds=240,
        )
        pexels = ProviderCandidate(
            provider_id="pexels",
            external_id="pexels-long",
            title="Real party crowd dancing footage",
            url="https://example.invalid/pexels-long",
            duration_seconds=240,
        )

        self.assertFalse(candidate_matches_duration(youtube, config))
        self.assertTrue(candidate_matches_duration(pexels, config))


class FailingProvider:
    enabled = True

    def __init__(self, provider_id: str, priority: int) -> None:
        self.provider_id = provider_id
        self.priority = priority
        self.downloaded: list[str] = []

    def search(self, query: str, limit: int) -> list[ProviderCandidate]:
        return [
            ProviderCandidate(
                provider_id=self.provider_id,
                external_id=f"{self.provider_id}-{index}",
                title=f"Real party crowd dancing footage {index}",
                url=f"https://example.invalid/{self.provider_id}/{index}",
                duration_seconds=15,
            )
            for index in range(limit)
        ]

    def download_candidate(
        self,
        candidate: ProviderCandidate,
        _data_dir: Path | None = None,
    ) -> None:
        self.downloaded.append(candidate.external_id)
        raise RuntimeError("intentional provider fairness probe")


if __name__ == "__main__":
    unittest.main()
