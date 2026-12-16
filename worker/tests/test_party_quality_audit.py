from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from vj_engine.database import database_session
from vj_engine.party_quality import audit_party_quality


class PartyQualityAuditTests(unittest.TestCase):
    def test_audit_marks_bad_ready_assets_without_touching_good_assets(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory) / "data"
            database_path = data_dir / "library.sqlite3"
            rejected_proxy = data_dir / "cache/assets/rejected/proxy.mp4"
            rejected_proxy.parent.mkdir(parents=True)
            rejected_proxy.write_bytes(b"large rejected proxy")

            with database_session(database_path) as connection:
                insert_ready_asset(
                    connection,
                    "asset_bad",
                    "Best transition known to man (DJ Jazzy Jeff)",
                    "bad-youtube-1",
                )
                insert_ready_asset(
                    connection,
                    "asset_text_overlay",
                    "FLAUNT Warehouse rave Worcester 23.07.22",
                    "text-overlay-youtube-1",
                    analysis_flags=("text-heavy-risk",),
                )
                insert_ready_asset(
                    connection,
                    "asset_music_context",
                    "Midnight Collision",
                    "music-context-youtube-1",
                    motion=0.06,
                    quality_score=0.68,
                    provider_metadata={
                        "description": "Peak time hard techno club mix release.",
                        "tags": ["hard techno", "club mix"],
                    },
                )
                insert_ready_asset(
                    connection,
                    "asset_good",
                    "Warehouse rave crowd dancing footage",
                    "good-youtube-1",
                )
                insert_ready_asset(
                    connection,
                    "asset_stock_sport",
                    "Pixabay football soccer celebration party",
                    "stock-sport-1",
                    provider_id="pixabay",
                    provider_metadata={
                        "tags": "football, soccer, sport, party, people"
                    },
                )
                insert_ready_asset(
                    connection,
                    "asset_stock_good",
                    "Pixabay people dancing party nightclub crowd",
                    "stock-good-1",
                    provider_id="pixabay",
                    provider_metadata={
                        "tags": "people dancing, club, crowd, party"
                    },
                )
                insert_ready_asset(
                    connection,
                    "asset_stock_wildlife",
                    "Pixabay leopard wildlife nature footage",
                    "stock-wildlife-1",
                    provider_id="pixabay",
                    provider_metadata={
                        "tags": "leopard, mammal, wildlife, zoo, nature"
                    },
                )
                insert_ready_asset(
                    connection,
                    "asset_stock_object",
                    "Pixabay turntable record player disco party",
                    "stock-object-1",
                    provider_id="pixabay",
                    provider_metadata={
                        "tags": "turntable, record player, disco, party"
                    },
                )
                insert_ready_asset(
                    connection,
                    "asset_stock_low_motion",
                    "Pexels person dancing in the field",
                    "stock-field-1",
                    provider_id="pexels",
                    motion=0.019,
                    quality_score=0.54,
                    provider_metadata={
                        "provider_page": (
                            "https://www.pexels.com/video/"
                            "a-person-dancing-in-the-field-4609547/"
                        ),
                        "tags": "person, dancing, field, outdoors",
                    },
                )
                insert_ready_asset(
                    connection,
                    "asset_stock_sub_hd",
                    "Pexels group friends dancing party",
                    "stock-sub-hd-1",
                    provider_id="pexels",
                    proxy_path=rejected_proxy,
                    width=1280,
                    height=720,
                    provider_metadata={
                        "tags": "friends, dancing, party, crowd"
                    },
                )

            dry_run = audit_party_quality(data_dir)
            self.assertTrue(rejected_proxy.exists())
            applied = audit_party_quality(data_dir, apply=True)

            with database_session(database_path) as connection:
                statuses = {
                    row["id"]: row["status"]
                    for row in connection.execute(
                        "SELECT id, status FROM assets ORDER BY id"
                    ).fetchall()
                }
                candidate_status = connection.execute(
                    """
                    SELECT status FROM provider_candidates
                    WHERE external_id = 'bad-youtube-1'
                    """
                ).fetchone()["status"]
                rejected_proxy_path = connection.execute(
                    "SELECT proxy_path FROM assets WHERE id = 'asset_stock_sub_hd'"
                ).fetchone()["proxy_path"]

            self.assertEqual(dry_run["rejected"], 8)
            self.assertEqual(applied["rejected"], 8)
            self.assertEqual(statuses["asset_bad"], "rejected")
            self.assertEqual(statuses["asset_music_context"], "rejected")
            self.assertEqual(statuses["asset_text_overlay"], "rejected")
            self.assertEqual(statuses["asset_stock_sport"], "rejected")
            self.assertEqual(statuses["asset_stock_wildlife"], "rejected")
            self.assertEqual(statuses["asset_stock_object"], "rejected")
            self.assertEqual(statuses["asset_stock_low_motion"], "rejected")
            self.assertEqual(statuses["asset_stock_sub_hd"], "rejected")
            self.assertEqual(statuses["asset_good"], "ready")
            self.assertEqual(statuses["asset_stock_good"], "ready")
            self.assertEqual(candidate_status, "quality-filtered")
            self.assertIsNone(rejected_proxy_path)
            self.assertFalse(rejected_proxy.exists())


def insert_ready_asset(
    connection,
    asset_id: str,
    title: str,
    external_id: str,
    analysis_flags: tuple[str, ...] = (),
    motion: float = 0.12,
    quality_score: float = 0.75,
    provider_id: str = "youtube",
    provider_metadata: dict[str, object] | None = None,
    proxy_path: Path | None = None,
    width: int = 1920,
    height: int = 1080,
) -> None:
    metadata_payload = {
        "id": external_id,
        "external_id": external_id,
        "title": title,
        "webpage_url": f"https://www.youtube.com/watch?v={external_id}",
        **(provider_metadata or {}),
    }
    metadata = {
        "analysis": {"flags": list(analysis_flags)},
        "provider": {"id": provider_id, "metadata": metadata_payload},
    }
    connection.execute(
        """
        INSERT INTO assets (
          id, source_hash, source_path, provider_id, title, status,
          duration_seconds, width, height, quality_score, motion, metadata_json,
          proxy_path
        )
        VALUES (?, ?, ?, ?, ?, 'ready', 60, ?, ?, ?, ?, ?, ?)
        """,
        (
            asset_id,
            f"hash-{asset_id}",
            f"/tmp/{asset_id}.mp4",
            provider_id,
            title,
            width,
            height,
            quality_score,
            motion,
            json.dumps(metadata, sort_keys=True),
            str(proxy_path) if proxy_path else None,
        ),
    )
    connection.execute(
        """
        INSERT INTO provider_candidates (
          id, provider_id, external_id, title, url, status, score, metadata_json
        )
        VALUES (?, 'youtube', ?, ?, ?, 'ready', 0, '{}')
        """,
        (
            f"cand-{external_id}",
            external_id,
            title,
            f"https://www.youtube.com/watch?v={external_id}",
        ),
    )


if __name__ == "__main__":
    unittest.main()
