from __future__ import annotations

import sqlite3
import tempfile
import unittest
from pathlib import Path

from vj_engine.database import connect_database, migrate_database


class DatabaseMigrationTests(unittest.TestCase):
    def test_legacy_track_links_are_verified_migrated_and_removed(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            database_path = Path(temporary_directory) / "library.sqlite3"
            connection = connect_database(database_path)
            try:
                migrate_database(connection)
                self._seed_legacy_link(connection)

                migrate_database(connection)

                self.assertIsNone(self._legacy_table(connection))
                self.assertEqual(self._count(connection, "canonical_tracks"), 1)
                self.assertEqual(self._count(connection, "track_identifiers"), 1)
                self.assertEqual(self._count(connection, "visual_asset_links"), 1)

                migrate_database(connection)
                self.assertEqual(self._count(connection, "visual_asset_links"), 1)
            finally:
                connection.close()

    def _seed_legacy_link(self, connection: sqlite3.Connection) -> None:
        connection.execute(
            """
            INSERT INTO assets (
              id, source_hash, source_path, provider_id, title, status
            ) VALUES ('asset-1', 'hash-1', '/tmp/asset-1.mp4',
              'local-folder', 'Legacy visual', 'ready')
            """
        )
        connection.execute(
            """
            CREATE TABLE track_clip_links (
              track_id TEXT NOT NULL,
              asset_id TEXT NOT NULL,
              source TEXT NOT NULL,
              match_score REAL NOT NULL DEFAULT 1,
              created_from TEXT,
              context_json TEXT NOT NULL DEFAULT '{}',
              created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
              updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (track_id, asset_id, source)
            )
            """
        )
        connection.execute(
            """
            INSERT INTO track_clip_links (
              track_id, asset_id, source, match_score, created_from
            ) VALUES ('spotify:track:legacy', 'asset-1', 'library', 0.9,
              'legacy-test')
            """
        )

    def _legacy_table(self, connection: sqlite3.Connection) -> sqlite3.Row | None:
        return connection.execute(
            """
            SELECT 1 FROM sqlite_master
            WHERE type = 'table' AND name = 'track_clip_links'
            """
        ).fetchone()

    def _count(self, connection: sqlite3.Connection, table: str) -> int:
        return int(connection.execute(f"SELECT count(*) FROM {table}").fetchone()[0])


if __name__ == "__main__":
    unittest.main()
