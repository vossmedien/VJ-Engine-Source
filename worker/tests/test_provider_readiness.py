from __future__ import annotations

import json
import os
import unittest
from unittest.mock import patch

from vj_engine.database import PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID, YOUTUBE_PROVIDER_ID
from vj_engine.provider_readiness import (
    ProviderReadinessOptions,
    provider_readiness_report,
)
from vj_engine.providers import ProviderCandidate, ProviderError


class ProviderReadinessTests(unittest.TestCase):
    def test_smoke_report_marks_missing_stock_credentials_without_failing(self) -> None:
        env = {
            key: value
            for key, value in os.environ.items()
            if key not in {"PEXELS_API_KEY", "PIXABAY_API_KEY", "PEXABAY_API_KEY"}
        }

        with patch.dict(os.environ, env, clear=True):
            report = provider_readiness_report(
                ProviderReadinessOptions(live=False),
                providers={YOUTUBE_PROVIDER_ID: FakeYouTubeProvider()},
            )

        self.assertTrue(report["ok"])
        self.assertEqual(report["summary"]["fallbackReady"], True)
        self.assertEqual(report["summary"]["liveReadyProviderIds"], [])
        self.assertIn(PEXELS_PROVIDER_ID, report["summary"]["unavailableProviderIds"])
        self.assertIn(PIXABAY_PROVIDER_ID, report["summary"]["unavailableProviderIds"])

    def test_live_report_collects_secret_safe_candidate_samples(self) -> None:
        env = {
            **os.environ,
            "PEXELS_API_KEY": "super-secret-pexels",
            "PIXABAY_API_KEY": "super-secret-pixabay",
        }

        with patch.dict(os.environ, env, clear=True):
            report = provider_readiness_report(
                ProviderReadinessOptions(live=True, limit=2),
                providers={
                    YOUTUBE_PROVIDER_ID: FakeYouTubeProvider(),
                    PEXELS_PROVIDER_ID: FakeProvider(PEXELS_PROVIDER_ID),
                    PIXABAY_PROVIDER_ID: FakeProvider(PIXABAY_PROVIDER_ID),
                },
            )

        self.assertTrue(report["ok"])
        self.assertTrue(report["summary"]["networkLiveReady"])
        payload = json.dumps(report, sort_keys=True)
        self.assertNotIn("super-secret-pexels", payload)
        self.assertNotIn("super-secret-pixabay", payload)
        self.assertIn("PEXELS_API_KEY", payload)
        self.assertIn("PIXABAY_API_KEY", payload)

    def test_live_report_marks_hard_provider_gate(self) -> None:
        env = {**os.environ, "PEXELS_API_KEY": "secret-pexels"}

        with patch.dict(os.environ, env, clear=True):
            report = provider_readiness_report(
                ProviderReadinessOptions(live=True),
                providers={
                    YOUTUBE_PROVIDER_ID: FakeYouTubeProvider(),
                    PEXELS_PROVIDER_ID: FailingProvider(
                        "HTTP Error 429: Too Many Requests for secret-pexels"
                    ),
                },
            )

        pexels = provider_by_id(report, PEXELS_PROVIDER_ID)
        self.assertEqual(pexels["status"], "blocked")
        self.assertIn("[secret]", pexels["reason"])
        self.assertNotIn("secret-pexels", json.dumps(report, sort_keys=True))
        self.assertFalse(report["summary"]["networkLiveReady"])

    def test_youtube_auth_readiness_is_secret_safe(self) -> None:
        report = provider_readiness_report(
            ProviderReadinessOptions(live=False),
            providers={YOUTUBE_PROVIDER_ID: AuthConfiguredYouTubeProvider()},
        )

        youtube = provider_by_id(report, YOUTUBE_PROVIDER_ID)
        tool = youtube["tool"]
        self.assertTrue(tool["auth"]["cookiesFileConfigured"])
        self.assertTrue(tool["auth"]["extractorArgsConfigured"])
        self.assertEqual(tool["auth"]["extractorArgsCount"], 2)
        self.assertNotIn("secret-visitor", json.dumps(report, sort_keys=True))


class FakeYouTubeProvider:
    def tool_payload(self) -> dict[str, object]:
        return {
            "provider": YOUTUBE_PROVIDER_ID,
            "yt_dlp": {
                "exists": True,
                "js_runtime": "node:/fake/node",
                "native_homebrew": True,
                "path": "/opt/homebrew/bin/yt-dlp",
                "version": "2099.01.01",
            },
        }

    def search(self, query: str, limit: int) -> list[ProviderCandidate]:
        return FakeProvider(YOUTUBE_PROVIDER_ID).search(query, limit)


class AuthConfiguredYouTubeProvider(FakeYouTubeProvider):
    def tool_payload(self) -> dict[str, object]:
        payload = super().tool_payload()
        yt_dlp = payload["yt_dlp"]
        yt_dlp["auth"] = {
            "cookiesFileConfigured": True,
            "cookiesFromBrowserConfigured": False,
            "extractorArgsConfigured": True,
            "extractorArgsCount": 2,
            "impersonateConfigured": True,
            "rawExtractorArg": "youtube:visitor_data=secret-visitor",
            "sleepRequestsConfigured": True,
        }
        return payload


class FakeProvider:
    def __init__(self, provider_id: str) -> None:
        self.provider_id = provider_id

    def search(self, query: str, limit: int) -> list[ProviderCandidate]:
        return [
            ProviderCandidate(
                provider_id=self.provider_id,
                external_id=f"{self.provider_id}-{index}",
                title=f"{query} sample {index}",
                url=f"https://example.test/{self.provider_id}/{index}",
                duration_seconds=42,
                channel="Readiness Fixture",
            )
            for index in range(limit)
        ]


class FailingProvider:
    def __init__(self, message: str) -> None:
        self.message = message

    def search(self, query: str, limit: int) -> list[ProviderCandidate]:
        raise ProviderError(self.message)


def provider_by_id(report: dict[str, object], provider_id: str) -> dict[str, object]:
    providers = report["providers"]
    assert isinstance(providers, list)

    for provider in providers:
        if isinstance(provider, dict) and provider.get("id") == provider_id:
            return provider

    raise AssertionError(f"Provider missing from report: {provider_id}")


if __name__ == "__main__":
    unittest.main()
