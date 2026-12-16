from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from vj_engine.database import (
    AI_GOOGLE_PROVIDER_ID,
    UPLOADS_PROVIDER_ID,
    database_session,
)
from vj_engine.ingest import (
    IngestOptions,
    create_test_video,
    ingest_files,
    migrate_library,
)
from vj_engine.media_tools import resolve_media_tools


class IngestTrackLinkTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tools = resolve_media_tools()

    def test_existing_asset_ingest_can_add_new_track_link(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "existing.mp4"
            create_test_video(source, pattern="testsrc2", duration_seconds=1.0, tools=self.tools)

            first = ingest_files([source], IngestOptions(data_dir=data_dir))[0]
            second = ingest_files(
                [source],
                IngestOptions(
                    data_dir=data_dir,
                    provider_id=AI_GOOGLE_PROVIDER_ID,
                    source_metadata={
                        "source": "event-mode",
                        "track_links": [
                            {
                                "canonicalTrackId": "spotify:track:second",
                                "trackIds": ["spotify:track:second"],
                                "source": "event-mode",
                                "title": "Second Track",
                            }
                        ],
                        "track_context": {
                            "title": "Second Track",
                            "trackId": "spotify:track:second",
                        },
                    },
                    source_url="ai-google://second",
                ),
            )[0]

            self.assertEqual(first.asset_id, second.asset_id)
            self.assertTrue(second.deduped)

            with database_session(data_dir / "library.sqlite3") as connection:
                link = connection.execute(
                    """
                    SELECT asset_id, created_from, source
                    FROM visual_asset_links AS links
                    JOIN track_identifiers AS identifiers
                      ON identifiers.canonical_track_id = links.canonical_track_id
                    WHERE identifiers.value = ?
                    """,
                    ("spotify:track:second",),
                ).fetchone()

            self.assertEqual(link["asset_id"], first.asset_id)
            self.assertEqual(link["created_from"], "ai-google://second")
            self.assertEqual(link["source"], "ai-google:event-mode")

    def test_upload_ingest_accepts_optional_structured_track_links(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "linked-upload.mp4"
            create_test_video(source, pattern="testsrc2", duration_seconds=1.0, tools=self.tools)
            migrate_library(data_dir)

            with database_session(data_dir / "library.sqlite3") as connection:
                connection.execute(
                    """
                    INSERT INTO canonical_tracks (id, canonical_key, title, artist)
                    VALUES ('canonical:upload-one', 'upload-one', 'Upload One', 'Artist')
                    """
                )

            result = ingest_files(
                [source],
                IngestOptions(
                    data_dir=data_dir,
                    provider_id=UPLOADS_PROVIDER_ID,
                    source_url="upload://session/file",
                    source_metadata={
                        "track_links": [
                            {
                                "canonicalTrackId": "canonical:upload-one",
                                "trackIds": ["spotify:track:upload-one"],
                                "title": "Upload One",
                                "artist": "Artist",
                                "source": "manual",
                                "matchScore": 100,
                            }
                        ]
                    },
                ),
            )[0]

            with database_session(data_dir / "library.sqlite3") as connection:
                link = connection.execute(
                    """
                    SELECT canonical_track_id, source, match_score, context_json
                    FROM visual_asset_links
                    WHERE asset_id = ?
                    """,
                    (result.asset_id,),
                ).fetchone()

            self.assertEqual(link["canonical_track_id"], "canonical:upload-one")
            self.assertEqual(link["source"], "uploads:manual")
            self.assertEqual(link["match_score"], 100)
            self.assertEqual(json.loads(link["context_json"])["title"], "Upload One")

    def test_unstructured_track_id_is_not_a_link_write_path(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "data"
            source = root / "unlinked-upload.mp4"
            create_test_video(source, pattern="testsrc2", duration_seconds=1.0, tools=self.tools)

            result = ingest_files(
                [source],
                IngestOptions(
                    data_dir=data_dir,
                    provider_id=UPLOADS_PROVIDER_ID,
                    source_metadata={
                        "track_id": "spotify:track:removed-write-path",
                        "track_links": [],
                    },
                ),
            )[0]

            with database_session(data_dir / "library.sqlite3") as connection:
                count = connection.execute(
                    "SELECT count(*) AS count FROM visual_asset_links WHERE asset_id = ?",
                    (result.asset_id,),
                ).fetchone()["count"]

            self.assertEqual(result.status, "ready")
            self.assertEqual(count, 0)


if __name__ == "__main__":
    unittest.main()
