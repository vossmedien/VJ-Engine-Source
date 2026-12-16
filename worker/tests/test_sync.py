from __future__ import annotations

import hashlib
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from vj_engine.curator import CuratorConfig, build_curator, offline_library_summary
from vj_engine.database import LOCAL_PROVIDER_ID, database_session
from vj_engine.ingest import create_test_video
from vj_engine.media_tools import resolve_media_tools
from vj_engine.sync import (
    LibraryExportOptions,
    LibraryImportOptions,
    SyncAborted,
    SyncIntegrityError,
    export_library_bundle,
    import_library_bundle,
    run_headless_smoke,
    server_profile,
    sync_status,
)


class SyncTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tools = resolve_media_tools()

    def test_export_import_bundle_keeps_player_offline_without_secrets(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = create_source_library(root, self.tools)
            server_dir = root / "server-data"
            player_dir = root / "player-data"
            bundle_path = root / "library.zip"
            run_local_curator(source_dir, server_dir)

            exported = export_library_bundle(
                LibraryExportOptions(data_dir=server_dir, output_path=bundle_path)
            )
            imported = import_library_bundle(
                LibraryImportOptions(data_dir=player_dir, bundle_path=bundle_path)
            )
            repeated = import_library_bundle(
                LibraryImportOptions(data_dir=player_dir, bundle_path=bundle_path)
            )
            offline = offline_library_summary(player_dir)
            manifest = read_bundle_manifest(bundle_path)
            manifest_text = json.dumps(manifest, sort_keys=True)

            self.assertTrue(exported["ok"])
            self.assertGreaterEqual(exported["asset_count"], 2)
            self.assertEqual(imported["imported_count"], exported["asset_count"])
            self.assertEqual(repeated["imported_count"], 0)
            self.assertTrue(
                all(
                    item["reason"] == "unchanged" for item in repeated["skipped_assets"]
                )
            )
            self.assertGreaterEqual(offline["ready_count"], 2)
            self.assertEqual(offline["network_required"], False)
            self.assertEqual(manifest["source"]["secrets_included"], False)
            self.assertNotIn(str(source_dir), manifest_text)
            self.assertNotIn("PEXELS_API_KEY", manifest_text)
            self.assertNotIn("PIXABAY_API_KEY", manifest_text)
            for asset in manifest["assets"]:
                proxy_file = next(
                    file_entry
                    for file_entry in asset["files"]
                    if file_entry["role"] == "proxy"
                )
                metadata = asset["metadata_json"]
                self.assertEqual(metadata["proxy_frame_rate_mode"], "cfr")
                self.assertEqual(metadata["proxy_sha256"], proxy_file["sha256"])

            with database_session(player_dir / "library.sqlite3") as connection:
                rows = [
                    row
                    for row in connection.execute(
                        "SELECT proxy_path, metadata_json FROM assets WHERE status = 'ready'"
                    ).fetchall()
                ]

            for row in rows:
                proxy_path = Path(row["proxy_path"])
                metadata = json.loads(row["metadata_json"])
                self.assertTrue(proxy_path.is_file())
                self.assertEqual(metadata["proxy_frame_rate_mode"], "cfr")
                self.assertEqual(
                    metadata["proxy_sha256"],
                    hashlib.sha256(proxy_path.read_bytes()).hexdigest(),
                )

    def test_sync_strips_cfr_marker_when_proxy_sha_does_not_match(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = create_source_library(root, self.tools)
            server_dir = root / "server-data"
            player_dir = root / "player-data"
            valid_bundle = root / "valid.zip"
            mismatched_bundle = root / "mismatched.zip"
            stale_export = root / "stale-export.zip"
            run_local_curator(source_dir, server_dir)
            export_library_bundle(
                LibraryExportOptions(data_dir=server_dir, output_path=valid_bundle)
            )
            mismatched_asset_id = rewrite_first_proxy_marker_sha(
                valid_bundle,
                mismatched_bundle,
                "0" * 64,
            )

            imported = import_library_bundle(
                LibraryImportOptions(
                    data_dir=player_dir,
                    bundle_path=mismatched_bundle,
                )
            )

            with database_session(player_dir / "library.sqlite3") as connection:
                imported_row = connection.execute(
                    "SELECT metadata_json FROM assets WHERE id = ?",
                    (mismatched_asset_id,),
                ).fetchone()

            self.assertGreaterEqual(imported["imported_count"], 1)
            imported_metadata = json.loads(imported_row["metadata_json"])
            self.assertNotIn("proxy_frame_rate", imported_metadata)
            self.assertNotIn("proxy_frame_rate_mode", imported_metadata)
            self.assertNotIn("proxy_sha256", imported_metadata)

            with database_session(server_dir / "library.sqlite3") as connection:
                source_row = connection.execute(
                    "SELECT proxy_path FROM assets WHERE id = ?",
                    (mismatched_asset_id,),
                ).fetchone()

            source_proxy = Path(source_row["proxy_path"])
            source_proxy.write_bytes(source_proxy.read_bytes() + b"stale-proxy-mutation")

            export_library_bundle(
                LibraryExportOptions(data_dir=server_dir, output_path=stale_export)
            )
            stale_manifest = read_bundle_manifest(stale_export)
            stale_asset = next(
                asset
                for asset in stale_manifest["assets"]
                if asset["id"] == mismatched_asset_id
            )
            self.assertNotIn("proxy_frame_rate", stale_asset["metadata_json"])
            self.assertNotIn("proxy_frame_rate_mode", stale_asset["metadata_json"])
            self.assertNotIn("proxy_sha256", stale_asset["metadata_json"])

    def test_export_abort_does_not_publish_bundle(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = create_source_library(root, self.tools)
            server_dir = root / "server-data"
            bundle_path = root / "aborted.zip"
            run_local_curator(source_dir, server_dir)

            with self.assertRaises(SyncAborted):
                export_library_bundle(
                    LibraryExportOptions(
                        data_dir=server_dir,
                        output_path=bundle_path,
                        abort_after_assets=1,
                    )
                )

            self.assertFalse(bundle_path.exists())
            self.assertFalse(bundle_path.with_suffix(".zip.tmp").exists())

    def test_v2_bundle_roundtrips_structured_track_links_and_preserves_local_manual(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = create_source_library(root, self.tools)
            server_dir = root / "server-data"
            player_dir = root / "player-data"
            first_bundle = root / "first.zip"
            second_bundle = root / "second.zip"
            run_local_curator(source_dir, server_dir)

            with database_session(server_dir / "library.sqlite3") as connection:
                asset_id = connection.execute(
                    "SELECT id FROM assets WHERE status = 'ready' ORDER BY id LIMIT 1"
                ).fetchone()["id"]
                connection.execute(
                    """
                    INSERT INTO canonical_tracks (
                      id, canonical_key, title, artist, metadata_provenance_json
                    ) VALUES (
                      'canonical:bundle-track', 'bundle-track',
                      'Bundle Track', 'Bundle Artist', '["manual"]'
                    )
                    """
                )
                connection.execute(
                    """
                    INSERT INTO track_identifiers (
                      canonical_track_id, provider, identifier_type, value
                    ) VALUES (
                      'canonical:bundle-track', 'spotify', 'track-id',
                      'spotify:track:bundle-track'
                    )
                    """
                )
                connection.execute(
                    """
                    INSERT INTO visual_asset_links (
                      canonical_track_id, asset_id, source, match_score,
                      created_from, context_json
                    ) VALUES (
                      'canonical:bundle-track', ?, 'uploads:manual', 100,
                      'library-editor', '{"title":"Bundle Track","artist":"Bundle Artist"}'
                    )
                    """,
                    (asset_id,),
                )

            export_library_bundle(
                LibraryExportOptions(data_dir=server_dir, output_path=first_bundle)
            )
            manifest = read_bundle_manifest(first_bundle)
            linked_asset = next(
                asset for asset in manifest["assets"] if asset["id"] == asset_id
            )
            self.assertEqual(manifest["schema_version"], 2)
            self.assertEqual(
                linked_asset["track_links"][0]["canonical_track"]["identifiers"][0]["value"],
                "spotify:track:bundle-track",
            )

            first_import = import_library_bundle(
                LibraryImportOptions(data_dir=player_dir, bundle_path=first_bundle)
            )
            self.assertEqual(first_import["imported_track_links"], 1)

            with database_session(player_dir / "library.sqlite3") as connection:
                connection.execute(
                    """
                    INSERT INTO canonical_tracks (id, canonical_key, title, artist)
                    VALUES ('canonical:local-only', 'local-only', 'Local', 'Operator')
                    """
                )
                connection.execute(
                    """
                    INSERT INTO visual_asset_links (
                      canonical_track_id, asset_id, source, context_json
                    ) VALUES ('canonical:local-only', ?, 'uploads:manual', '{}')
                    """,
                    (asset_id,),
                )

            with database_session(server_dir / "library.sqlite3") as connection:
                connection.execute(
                    "UPDATE assets SET updated_at = '2030-01-01 00:00:00' WHERE id = ?",
                    (asset_id,),
                )

            export_library_bundle(
                LibraryExportOptions(data_dir=server_dir, output_path=second_bundle)
            )
            import_library_bundle(
                LibraryImportOptions(data_dir=player_dir, bundle_path=second_bundle)
            )

            with database_session(player_dir / "library.sqlite3") as connection:
                sources = {
                    row["source"]
                    for row in connection.execute(
                        "SELECT source FROM visual_asset_links WHERE asset_id = ?",
                        (asset_id,),
                    ).fetchall()
                }

            self.assertIn("bundle:uploads:manual", sources)
            self.assertIn("uploads:manual", sources)

    def test_v1_bundle_remains_importable_without_track_links(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = create_source_library(root, self.tools)
            server_dir = root / "server-data"
            player_dir = root / "player-data"
            v2_bundle = root / "v2.zip"
            v1_bundle = root / "v1.zip"
            run_local_curator(source_dir, server_dir)
            export_library_bundle(
                LibraryExportOptions(data_dir=server_dir, output_path=v2_bundle)
            )
            downgrade_bundle_to_v1(v2_bundle, v1_bundle)

            imported = import_library_bundle(
                LibraryImportOptions(data_dir=player_dir, bundle_path=v1_bundle)
            )

            self.assertGreaterEqual(imported["imported_count"], 2)
            self.assertEqual(imported["imported_track_links"], 0)

    def test_delta_export_filters_by_inclusive_utc_cursor(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = create_source_library(root, self.tools)
            server_dir = root / "server-data"
            bundle_path = root / "delta.zip"
            run_local_curator(source_dir, server_dir)

            with database_session(server_dir / "library.sqlite3") as connection:
                rows = connection.execute(
                    "SELECT id FROM assets WHERE status = 'ready' ORDER BY id"
                ).fetchall()
                self.assertGreaterEqual(len(rows), 2)
                connection.execute(
                    "UPDATE assets SET updated_at = '2026-07-13 12:00:00' WHERE id = ?",
                    (rows[0]["id"],),
                )
                connection.execute(
                    "UPDATE assets SET updated_at = '2026-07-13 12:05:00' WHERE id = ?",
                    (rows[1]["id"],),
                )

            exported = export_library_bundle(
                LibraryExportOptions(
                    data_dir=server_dir,
                    output_path=bundle_path,
                    updated_after="2026-07-13T12:05:00Z",
                )
            )
            manifest = read_bundle_manifest(bundle_path)

            self.assertEqual(exported["asset_count"], 1)
            self.assertEqual(
                manifest["filters"]["updated_after"], "2026-07-13 12:05:00"
            )
            self.assertEqual(manifest["assets"][0]["id"], rows[1]["id"])
            self.assertTrue(exported["sync_cursor"].endswith("+00:00"))

    def test_import_abort_does_not_write_player_assets(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = create_source_library(root, self.tools)
            server_dir = root / "server-data"
            player_dir = root / "player-data"
            bundle_path = root / "library.zip"
            run_local_curator(source_dir, server_dir)
            export_library_bundle(
                LibraryExportOptions(data_dir=server_dir, output_path=bundle_path)
            )

            with self.assertRaises(SyncAborted):
                import_library_bundle(
                    LibraryImportOptions(
                        data_dir=player_dir,
                        bundle_path=bundle_path,
                        abort_after_assets=1,
                    )
                )

            offline = offline_library_summary(player_dir)
            self.assertEqual(offline["ready_count"], 0)

    def test_import_rejects_tampered_bundle_file(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = create_source_library(root, self.tools)
            server_dir = root / "server-data"
            player_dir = root / "player-data"
            bundle_path = root / "library.zip"
            tampered_path = root / "tampered.zip"
            run_local_curator(source_dir, server_dir)
            export_library_bundle(
                LibraryExportOptions(data_dir=server_dir, output_path=bundle_path)
            )
            tamper_first_asset_file(bundle_path, tampered_path)

            with self.assertRaises(SyncIntegrityError):
                import_library_bundle(
                    LibraryImportOptions(data_dir=player_dir, bundle_path=tampered_path)
                )

            offline = offline_library_summary(player_dir)
            self.assertEqual(offline["ready_count"], 0)

    def test_asset_id_conflict_is_skipped_traceably(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            source_dir = create_source_library(root, self.tools)
            server_dir = root / "server-data"
            player_dir = root / "player-data"
            bundle_path = root / "library.zip"
            run_local_curator(source_dir, server_dir)
            export_library_bundle(
                LibraryExportOptions(data_dir=server_dir, output_path=bundle_path)
            )
            manifest = read_bundle_manifest(bundle_path)
            conflicted_asset = manifest["assets"][0]

            with database_session(player_dir / "library.sqlite3") as connection:
                connection.execute(
                    """
                    INSERT INTO assets (
                      id, source_hash, source_path, provider_id, title, status
                    )
                    VALUES (?, 'different-hash', 'local:test', ?, 'Conflict', 'ready')
                    """,
                    (conflicted_asset["id"], LOCAL_PROVIDER_ID),
                )

            imported = import_library_bundle(
                LibraryImportOptions(data_dir=player_dir, bundle_path=bundle_path)
            )
            status = sync_status(player_dir)

            self.assertEqual(len(imported["conflicts"]), 1)
            self.assertEqual(
                imported["conflicts"][0]["asset_id"], conflicted_asset["id"]
            )
            self.assertGreaterEqual(imported["imported_count"], 1)
            self.assertGreaterEqual(len(status["sync_jobs"]), 1)

    def test_server_profile_is_secret_free_and_documents_boundaries(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            profile = server_profile(data_dir=Path(temporary_directory))
            text = json.dumps(profile, sort_keys=True)

            self.assertTrue(profile["ok"])
            self.assertEqual(profile["role"], "headless-curator")
            self.assertEqual(profile["player_required"], False)
            self.assertIn("PEXELS_API_KEY", text)
            self.assertNotIn("sk-proj", text)
            self.assertEqual(profile["sync"]["abortable"], True)

    def test_headless_smoke_exports_and_imports_for_offline_player(self) -> None:
        payload = run_headless_smoke()

        self.assertTrue(payload["ok"])
        self.assertTrue(payload["headless"]["ok"])
        self.assertGreaterEqual(payload["import"]["imported_count"], 2)
        self.assertGreaterEqual(payload["offline_player"]["ready_count"], 2)
        self.assertEqual(payload["offline_player"]["network_required"], False)


def create_source_library(root: Path, tools) -> Path:
    source_dir = root / "sources"
    source_dir.mkdir()
    create_test_video(
        source_dir / "techno-motion.mp4",
        pattern="testsrc2",
        duration_seconds=1.6,
        tools=tools,
    )
    create_test_video(
        source_dir / "laser-bars.mp4",
        pattern="smptebars",
        duration_seconds=1.4,
        tools=tools,
    )
    return source_dir


def run_local_curator(source_dir: Path, data_dir: Path) -> None:
    summary = build_curator(
        CuratorConfig(
            style="techno+laser",
            target_count=2,
            max_downloads=2,
            provider_ids=(LOCAL_PROVIDER_ID,),
            local_paths=(source_dir,),
        ),
        data_dir,
    ).run(data_dir)
    diagnostic = json.dumps(summary.to_dict(), sort_keys=True)
    assert summary.status == "completed", diagnostic
    assert summary.ready_assets >= 2, diagnostic


def read_bundle_manifest(bundle_path: Path) -> dict:
    with zipfile.ZipFile(bundle_path, "r") as bundle:
        return json.loads(bundle.read("manifest.json").decode("utf-8"))


def tamper_first_asset_file(source_bundle: Path, target_bundle: Path) -> None:
    manifest = read_bundle_manifest(source_bundle)
    tampered_name = manifest["assets"][0]["files"][0]["bundle_path"]

    with zipfile.ZipFile(source_bundle, "r") as source:
        with zipfile.ZipFile(target_bundle, "w") as target:
            for name in source.namelist():
                payload = b"tampered" if name == tampered_name else source.read(name)
                target.writestr(name, payload)


def rewrite_first_proxy_marker_sha(
    source_bundle: Path,
    target_bundle: Path,
    proxy_sha256: str,
) -> str:
    manifest = read_bundle_manifest(source_bundle)
    asset = next(
        candidate
        for candidate in manifest["assets"]
        if candidate["metadata_json"].get("proxy_frame_rate_mode") == "cfr"
    )
    asset["metadata_json"]["proxy_sha256"] = proxy_sha256

    with zipfile.ZipFile(source_bundle, "r") as source:
        with zipfile.ZipFile(target_bundle, "w") as target:
            for name in source.namelist():
                payload = (
                    json.dumps(manifest, sort_keys=True).encode("utf-8")
                    if name == "manifest.json"
                    else source.read(name)
                )
                target.writestr(name, payload)

    return str(asset["id"])


def downgrade_bundle_to_v1(source_bundle: Path, target_bundle: Path) -> None:
    with zipfile.ZipFile(source_bundle, "r") as source:
        manifest = json.loads(source.read("manifest.json").decode("utf-8"))
        manifest["schema_version"] = 1
        for asset in manifest["assets"]:
            asset.pop("track_links", None)

        with zipfile.ZipFile(target_bundle, "w") as target:
            for name in source.namelist():
                payload = (
                    json.dumps(manifest, sort_keys=True).encode("utf-8")
                    if name == "manifest.json"
                    else source.read(name)
                )
                target.writestr(name, payload)


if __name__ == "__main__":
    unittest.main()
