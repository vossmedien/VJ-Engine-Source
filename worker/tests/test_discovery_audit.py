from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from vj_engine.database import database_session
from vj_engine.discovery_audit import (
    LiveDiscoveryAuditOptions,
    StoredDiscoveryAuditOptions,
    discovery_audit_report,
    live_discovery_audit_report,
    stored_discovery_audit_report,
)
from vj_engine.providers import ProviderCandidate


class DiscoveryAuditTests(unittest.TestCase):
    def test_discovery_audit_covers_required_party_exclusions(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory, patch.dict(
            "os.environ",
            {
                "PEXELS_API_KEY": "",
                "PIXABAY_API_KEY": "",
                "PEXABAY_API_KEY": "",
            },
        ):
            report = discovery_audit_report(Path(temporary_directory) / "data")

        self.assertTrue(report["ok"])
        self.assertEqual(report["totals"]["accepted"], 3)
        self.assertEqual(report["totals"]["rejected"], 11)
        self.assertEqual(report["databaseStatusCounts"]["selected"], 3)
        self.assertEqual(report["databaseStatusCounts"]["rejected"], 10)
        self.assertEqual(report["databaseStatusCounts"]["off-topic"], 1)

        categories = report["categories"]
        for category in (
            "moving_party_youtube",
            "moving_party_stock",
            "retro_party_stock",
        ):
            self.assertTrue(categories[category]["accepted"])

        for category in (
            "static_still",
            "visualizer",
            "tutorial",
            "music_video_without_picture_match",
            "song_title_without_picture_match",
            "light_only",
            "watermarked_preview",
            "dance_competition",
            "off_theme_stock",
            "stock_junk_object_only",
        ):
            self.assertFalse(categories[category]["accepted"])
            self.assertEqual(categories[category]["status"], "rejected")

        self.assertEqual(
            categories["generic_off_topic_footage"]["status"],
            "off-topic",
        )

    def test_live_discovery_audit_scores_real_provider_candidates(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            report = live_discovery_audit_report(
                Path(temporary_directory) / "data",
                LiveDiscoveryAuditOptions(
                    limit=3,
                    provider_ids=("youtube", "pexels"),
                    query="real dance floor crowd party footage",
                ),
                providers={
                    "youtube": FakeProvider(
                        [
                            ProviderCandidate(
                                provider_id="youtube",
                                external_id="yt-party",
                                title="Real dance floor crowd party footage",
                                url="https://www.youtube.com/watch?v=party",
                            ),
                            ProviderCandidate(
                                provider_id="youtube",
                                external_id="yt-static",
                                title="One static image techno visualizer",
                                url="https://www.youtube.com/watch?v=static",
                            ),
                        ]
                    ),
                    "pexels": FakeProvider(
                        [
                            ProviderCandidate(
                                provider_id="pexels",
                                external_id="px-light",
                                title="Pexels club laser lights moving head lighting demo",
                                url="https://www.pexels.com/video/light/",
                            )
                        ]
                    ),
                },
            )

        self.assertTrue(report["ok"])
        self.assertEqual(report["sampledProviderIds"], ["youtube", "pexels"])
        self.assertEqual(report["unsampledProviderIds"], [])
        self.assertEqual(report["totals"]["accepted"], 1)
        self.assertEqual(report["databaseStatusCounts"]["selected"], 1)
        self.assertEqual(report["databaseStatusCounts"]["rejected"], 2)
        self.assertEqual(report["acceptedSamples"][0]["title"], "Real dance floor crowd party footage")

    def test_live_discovery_audit_supports_large_stock_pages(self) -> None:
        stock_candidates = [
            ProviderCandidate(
                provider_id="pexels",
                external_id=f"party-{index}",
                title=f"People dancing in nightclub party footage {index}",
                url=f"https://www.pexels.com/video/party-{index}/",
            )
            for index in range(25)
        ]
        stock_provider = FakeProvider(stock_candidates)

        with tempfile.TemporaryDirectory() as temporary_directory:
            report = live_discovery_audit_report(
                Path(temporary_directory) / "data",
                LiveDiscoveryAuditOptions(
                    limit=25,
                    page=5,
                    provider_ids=("pexels",),
                ),
                providers={"pexels": stock_provider},
            )

        self.assertTrue(report["ok"])
        self.assertEqual(report["page"], 5)
        self.assertEqual(report["totals"]["total"], 25)
        self.assertEqual(stock_provider.requested_limits, [25])

    def test_live_discovery_audit_fails_when_requested_provider_has_no_candidates(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            report = live_discovery_audit_report(
                Path(temporary_directory) / "data",
                LiveDiscoveryAuditOptions(
                    limit=3,
                    provider_ids=("youtube", "pexels"),
                    query="club dance floor crowd",
                ),
                providers={
                    "youtube": FakeProvider(
                        [
                            ProviderCandidate(
                                provider_id="youtube",
                                external_id="yt-party",
                                title="Club dance floor crowd party footage",
                                url="https://www.youtube.com/watch?v=party",
                            ),
                        ]
                    ),
                    "pexels": FakeProvider([]),
                },
            )

        self.assertFalse(report["ok"])
        self.assertEqual(report["sampledProviderIds"], ["youtube"])
        self.assertEqual(report["unsampledProviderIds"], ["pexels"])

    def test_live_discovery_audit_reports_missing_stock_credentials(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory, patch.dict(
            "os.environ",
            {
                "PEXELS_API_KEY": "",
                "PIXABAY_API_KEY": "",
                "PEXABAY_API_KEY": "",
            },
        ):
            report = live_discovery_audit_report(
                Path(temporary_directory) / "data",
                LiveDiscoveryAuditOptions(
                    provider_ids=("pexels",),
                    query="real dance floor crowd party footage",
                ),
            )

        self.assertFalse(report["ok"])
        self.assertEqual(report["providers"][0]["status"], "missing-credentials")
        self.assertEqual(report["totals"]["total"], 0)

    def test_stored_audit_reclassifies_only_stale_positive_candidates(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory) / "data"
            seed_stored_candidate(
                data_dir,
                ProviderCandidate(
                    provider_id="youtube",
                    external_id="good-party",
                    title="Real nightclub crowd dancing footage",
                    url="https://www.youtube.com/watch?v=good-party",
                ),
                "ready",
            )
            seed_stored_candidate(
                data_dir,
                ProviderCandidate(
                    provider_id="youtube",
                    external_id="official-video",
                    title="Artist - Dancing (Official Music Video)",
                    url="https://www.youtube.com/watch?v=official-video",
                    channel="ArtistVEVO",
                ),
                "ready",
            )
            seed_stored_candidate(
                data_dir,
                ProviderCandidate(
                    provider_id="youtube",
                    external_id="static",
                    title="One static image techno visualizer",
                    url="https://www.youtube.com/watch?v=static",
                ),
                "rejected",
            )
            seed_stored_candidate(
                data_dir,
                ProviderCandidate(
                    provider_id="pexels",
                    external_id="conservative",
                    title="People dancing in a crowded nightclub footage",
                    url="https://www.pexels.com/video/conservative/",
                ),
                "off-topic",
            )

            before = stored_discovery_audit_report(data_dir)
            applied = stored_discovery_audit_report(
                data_dir,
                StoredDiscoveryAuditOptions(apply=True),
            )
            after = stored_discovery_audit_report(data_dir)

            with database_session(data_dir / "library.sqlite3") as connection:
                statuses = {
                    row["external_id"]: row["status"]
                    for row in connection.execute(
                        "SELECT external_id, status FROM provider_candidates"
                    ).fetchall()
                }

        self.assertFalse(before["ok"])
        self.assertEqual(before["stalePositiveCount"], 1)
        self.assertEqual(before["conservativeRejectCount"], 1)
        self.assertTrue(applied["ok"])
        self.assertEqual(applied["appliedCount"], 1)
        self.assertTrue(after["ok"])
        self.assertEqual(after["stalePositiveCount"], 0)
        self.assertEqual(statuses["official-video"], "rejected")
        self.assertEqual(statuses["good-party"], "ready")
        self.assertEqual(statuses["static"], "rejected")
        self.assertEqual(statuses["conservative"], "off-topic")


class FakeProvider:
    def __init__(self, candidates: list[ProviderCandidate]) -> None:
        self.candidates = candidates
        self.requested_limits: list[int] = []

    def search(self, _query: str, limit: int) -> list[ProviderCandidate]:
        self.requested_limits.append(limit)
        return self.candidates[:limit]


def seed_stored_candidate(
    data_dir: Path,
    candidate: ProviderCandidate,
    status: str,
) -> None:
    with database_session(data_dir / "library.sqlite3") as connection:
        connection.execute(
            """
            INSERT INTO provider_candidates (
              id, provider_id, external_id, title, url, status,
              score, metadata_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                f"candidate-{candidate.external_id}",
                candidate.provider_id,
                candidate.external_id,
                candidate.title,
                candidate.url,
                status,
                1.0,
                json.dumps(candidate.to_dict(), sort_keys=True),
            ),
        )


if __name__ == "__main__":
    unittest.main()
