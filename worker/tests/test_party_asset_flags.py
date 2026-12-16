from __future__ import annotations

import json
import unittest

from vj_engine.party_quality import asset_party_quality_decision


class PartyAssetFlagTests(unittest.TestCase):
    def test_moving_stock_clip_with_people_survives_lighting_false_positives(
        self,
    ) -> None:
        row = stock_row(
            "Vibrant party scene with dancing friends",
            flags=["test-pattern", "too-dark"],
            motion=0.09,
        )

        self.assertTrue(asset_party_quality_decision(row).accepted)

    def test_light_only_stock_clip_remains_blocked(self) -> None:
        row = stock_row(
            "Abstract club lighting",
            flags=["test-pattern", "too-dark"],
            motion=0.09,
        )

        decision = asset_party_quality_decision(row)
        self.assertFalse(decision.accepted)
        self.assertEqual(decision.reason, "blocking tag: test-pattern")


def stock_row(title: str, *, flags: list[str], motion: float) -> dict[str, object]:
    return {
        "id": "asset-stock",
        "provider_id": "pexels",
        "title": title,
        "source_path": "/tmp/stock.mp4",
        "duration_seconds": 12,
        "width": 1920,
        "height": 1080,
        "score": 0.5,
        "quality_score": 0.5,
        "motion": motion,
        "metadata_json": json.dumps(
            {
                "analysis": {"flags": flags},
                "provider": {"metadata": {"description": title}},
            }
        ),
    }
