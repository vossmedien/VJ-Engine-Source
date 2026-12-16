from __future__ import annotations

import hashlib
import json
import shutil
import sqlite3
import tempfile
import uuid
import zipfile
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .analysis import analyze_library
from .curator import (
    CuratorConfig,
    asset_matches_filters,
    build_curator,
    load_asset_quality,
    offline_library_summary,
)
from .database import LOCAL_PROVIDER_ID, database_session
from .ingest import create_test_video
from .media_tools import resolve_media_tools
from .runtime import ensure_runtime_paths
from .sync_utils import (
    assert_safe_bundle_path,
    is_relative_to,
    row_to_dict,
    sanitize_json,
    sanitize_row,
    sanitize_value,
    sha256_file,
)
from .sync_bundle_manifest import (
    BUNDLE_SCHEMA_VERSION,
    MANIFEST_NAME,
    SyncIntegrityError,
    load_manifest,
    validate_manifest,
)
from .sync_track_links import (
    load_asset_track_links,
    replace_imported_track_links,
)


class SyncAborted(RuntimeError):
    pass


@dataclass(frozen=True)
class LibraryExportOptions:
    data_dir: Path | None = None
    output_path: Path = Path("library-bundle.zip")
    min_quality_score: float = 0
    required_tags: tuple[str, ...] = ()
    rejected_tags: tuple[str, ...] = ()
    updated_after: str | None = None
    limit: int | None = None
    abort_after_assets: int | None = None


@dataclass(frozen=True)
class LibraryImportOptions:
    data_dir: Path | None = None
    bundle_path: Path = Path("library-bundle.zip")
    abort_after_assets: int | None = None


@dataclass(frozen=True)
class HeadlessCuratorOptions:
    data_dir: Path | None = None
    style: str = "techno"
    target_count: int = 4
    max_downloads: int = 4
    per_query_limit: int = 5
    cache_quota_mb: int = 1024
    providers: tuple[str, ...] = (LOCAL_PROVIDER_ID,)
    local_paths: tuple[Path, ...] = ()
    export_path: Path | None = None


@dataclass
class ImportPlanItem:
    asset: dict[str, Any]
    target_id: str
    action: str
    files: list[dict[str, Any]] = field(default_factory=list)


def export_library_bundle(options: LibraryExportOptions) -> dict[str, Any]:
    runtime_paths = ensure_runtime_paths(options.data_dir)
    output_path = options.output_path.expanduser().resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = output_path.with_suffix(output_path.suffix + ".tmp")
    temporary_path.unlink(missing_ok=True)
    manifest = build_empty_manifest(options)
    skipped_assets: list[dict[str, str]] = []
    exported_assets = 0
    file_count = 0
    total_bytes = 0

    try:
        with database_session(runtime_paths.database) as connection:
            rows = load_export_assets(connection, options)

            with zipfile.ZipFile(temporary_path, "w") as bundle:
                for row in rows:
                    abort_if_requested(exported_assets, options.abort_after_assets)
                    asset_entry, file_entries, skip_reason = build_asset_manifest(
                        row,
                        connection,
                        Path(runtime_paths.cache),
                    )

                    if skip_reason:
                        skipped_assets.append(
                            {"asset_id": row["id"], "reason": skip_reason}
                        )
                        continue

                    for file_entry in file_entries:
                        source = Path(file_entry["source_path"])
                        bundle.write(
                            source,
                            arcname=file_entry["bundle_path"],
                            compress_type=zipfile.ZIP_STORED,
                        )
                        file_count += 1
                        total_bytes += int(file_entry["size"])
                        file_entry.pop("source_path", None)

                    asset_entry["files"] = file_entries
                    manifest["assets"].append(asset_entry)
                    exported_assets += 1

                manifest["summary"] = {
                    "asset_count": exported_assets,
                    "file_count": file_count,
                    "bytes": total_bytes,
                    "skipped_assets": skipped_assets,
                }
                bundle.writestr(
                    MANIFEST_NAME,
                    json.dumps(manifest, indent=2, sort_keys=True),
                    compress_type=zipfile.ZIP_DEFLATED,
                )

        temporary_path.replace(output_path)
    except Exception:
        temporary_path.unlink(missing_ok=True)
        raise

    return {
        "ok": True,
        "bundle": str(output_path),
        "manifest_schema_version": BUNDLE_SCHEMA_VERSION,
        "asset_count": exported_assets,
        "file_count": file_count,
        "bytes": total_bytes,
        "sync_cursor": manifest["exported_at"],
        "skipped_assets": skipped_assets,
        "aborted": False,
    }


def import_library_bundle(options: LibraryImportOptions) -> dict[str, Any]:
    runtime_paths = ensure_runtime_paths(options.data_dir)
    bundle_path = options.bundle_path.expanduser().resolve()
    stage_root = Path(runtime_paths.temp) / f"sync-import-{uuid.uuid4().hex}"
    imported_assets: list[dict[str, str]] = []
    conflicts: list[dict[str, str]] = []
    skipped_assets: list[dict[str, str]] = []
    copied_asset_dirs: list[Path] = []
    imported_track_links = 0

    try:
        with zipfile.ZipFile(bundle_path, "r") as bundle:
            manifest = load_manifest(bundle)
            validate_manifest(manifest)
            plan = build_import_plan(
                manifest,
                Path(runtime_paths.database),
                conflicts,
                skipped_assets,
            )
            verify_bundle_files(bundle, plan, stage_root, options.abort_after_assets)

        with database_session(runtime_paths.database) as connection:
            for item in plan:
                copy_staged_files(item, stage_root, Path(runtime_paths.cache))
                copied_asset_dirs.append(
                    Path(runtime_paths.cache) / "assets" / item.target_id
                )
                upsert_imported_asset(connection, item, manifest)
                imported_track_links += replace_imported_track_links(
                    connection,
                    asset=item.asset,
                    target_asset_id=item.target_id,
                    manifest=manifest,
                )
                imported_assets.append(
                    {
                        "source_asset_id": item.asset["id"],
                        "target_asset_id": item.target_id,
                        "action": item.action,
                    }
                )

            record_sync_job(connection, "sync-import", "completed", manifest)

    except Exception:
        for asset_dir in copied_asset_dirs:
            shutil.rmtree(asset_dir, ignore_errors=True)
        raise
    finally:
        shutil.rmtree(stage_root, ignore_errors=True)

    return {
        "ok": True,
        "bundle": str(bundle_path),
        "imported_count": len(imported_assets),
        "imported_assets": imported_assets,
        "imported_track_links": imported_track_links,
        "conflicts": conflicts,
        "skipped_assets": skipped_assets,
        "aborted": False,
    }


def run_headless_curator(options: HeadlessCuratorOptions) -> dict[str, Any]:
    config = CuratorConfig(
        style=options.style,
        target_count=max(1, options.target_count),
        max_downloads=max(1, options.max_downloads),
        per_query_limit=max(1, options.per_query_limit),
        cache_quota_mb=max(0, options.cache_quota_mb),
        provider_ids=options.providers,
        local_paths=options.local_paths,
    )
    summary = build_curator(config, options.data_dir).run(options.data_dir)
    analysis = analyze_library(options.data_dir)
    offline = offline_library_summary(options.data_dir)
    export_summary = None

    if options.export_path:
        export_summary = export_library_bundle(
            LibraryExportOptions(
                data_dir=options.data_dir,
                output_path=options.export_path,
            )
        )

    return {
        "ok": summary.status == "completed",
        "mode": "headless-curator",
        "summary": summary.to_dict(),
        "analysis": asdict(analysis),
        "offline": offline,
        "export": export_summary,
    }


def sync_status(data_dir: Path | None = None) -> dict[str, Any]:
    runtime_paths = ensure_runtime_paths(data_dir)

    with database_session(runtime_paths.database) as connection:
        curator_runs = [
            row_to_dict(row)
            for row in connection.execute(
                """
                SELECT id, style, status, summary_json, created_at, completed_at
                FROM curator_runs
                ORDER BY created_at DESC
                LIMIT 5
                """
            ).fetchall()
        ]
        sync_jobs = [
            row_to_dict(row)
            for row in connection.execute(
                """
                SELECT id, type, status, payload_json, error_message,
                       created_at, updated_at, completed_at
                FROM jobs
                WHERE type LIKE 'sync-%'
                ORDER BY updated_at DESC
                LIMIT 10
                """
            ).fetchall()
        ]

    return {
        "ok": True,
        "mode": "headless-curator",
        "network_required": False,
        "database": runtime_paths.database,
        "curator_runs": curator_runs,
        "sync_jobs": sync_jobs,
    }


def server_profile(
    *,
    data_dir: Path | None = None,
    export_dir: Path | None = None,
) -> dict[str, Any]:
    runtime_paths = ensure_runtime_paths(data_dir)
    export_root = (
        export_dir.expanduser().resolve() if export_dir else Path(runtime_paths.root)
    )

    return {
        "ok": True,
        "role": "headless-curator",
        "player_required": False,
        "live_output_required": False,
        "default_provider_ids": [LOCAL_PROVIDER_ID],
        "optional_provider_ids": ["youtube", "pexels", "pixabay"],
        "secret_contract": {
            "youtube": {
                "tool": "yt-dlp",
                "optional_secret_envs": [
                    "VJ_ENGINE_YOUTUBE_COOKIES_FILE",
                    "VJ_ENGINE_YOUTUBE_COOKIES_FROM_BROWSER",
                    "VJ_ENGINE_YOUTUBE_EXTRACTOR_ARGS",
                    "VJ_ENGINE_YOUTUBE_VISITOR_DATA",
                ],
            },
            "pexels": {"api_key_env": "PEXELS_API_KEY"},
            "pixabay": {"api_key_env": "PIXABAY_API_KEY"},
        },
        "paths": {
            "data": runtime_paths.root,
            "cache": runtime_paths.cache,
            "database": runtime_paths.database,
            "exports": str(export_root),
        },
        "sync": {
            "bundle_schema_version": BUNDLE_SCHEMA_VERSION,
            "abortable": True,
            "conflict_strategy": "skip-different-source-hash",
            "integrity": "sha256-per-file",
            "delta_cursor": "updated-at-inclusive-utc",
            "track_links": "v2-structured-read-only-bundle-sources",
            "authoritative_source": "single-upstream-per-import",
        },
    }


def run_headless_smoke() -> dict[str, Any]:
    with tempfile.TemporaryDirectory() as temporary_directory:
        root = Path(temporary_directory)
        source_dir = root / "sources"
        source_dir.mkdir()
        data_dir = root / "server-data"
        player_dir = root / "player-data"
        bundle_path = root / "bundle.zip"
        tools = resolve_media_tools()
        create_test_video(
            source_dir / "headless-motion.mp4",
            pattern="testsrc2",
            duration_seconds=1.6,
            tools=tools,
        )
        create_test_video(
            source_dir / "headless-bars.mp4",
            pattern="smptebars",
            duration_seconds=1.4,
            tools=tools,
        )
        headless = run_headless_curator(
            HeadlessCuratorOptions(
                data_dir=data_dir,
                style="techno+laser",
                target_count=2,
                max_downloads=2,
                providers=(LOCAL_PROVIDER_ID,),
                local_paths=(source_dir,),
                export_path=bundle_path,
            )
        )
        imported = import_library_bundle(
            LibraryImportOptions(data_dir=player_dir, bundle_path=bundle_path)
        )
        offline = offline_library_summary(player_dir)

        return {
            "ok": True,
            "headless": headless,
            "import": imported,
            "offline_player": offline,
        }


def build_empty_manifest(options: LibraryExportOptions) -> dict[str, Any]:
    return {
        "schema_version": BUNDLE_SCHEMA_VERSION,
        "bundle_id": f"bundle_{uuid.uuid4().hex}",
        "exported_at": datetime.now(UTC).isoformat(),
        "source": {
            "role": "headless-curator",
            "database": "library.sqlite3",
            "secrets_included": False,
        },
        "filters": {
            "min_quality_score": options.min_quality_score,
            "required_tags": list(options.required_tags),
            "rejected_tags": list(options.rejected_tags),
            "updated_after": normalize_sync_cursor(options.updated_after),
            "limit": options.limit,
        },
        "assets": [],
    }


def load_export_assets(
    connection: sqlite3.Connection,
    options: LibraryExportOptions,
) -> list[sqlite3.Row]:
    updated_after = normalize_sync_cursor(options.updated_after)
    query = """
        SELECT *
        FROM assets
        WHERE status = 'ready'
    """
    parameters: tuple[object, ...] = ()

    if updated_after:
        query += " AND datetime(updated_at) >= datetime(?)"
        parameters = (updated_after,)

    query += " ORDER BY quality_score DESC, score DESC, created_at ASC"
    rows = connection.execute(query, parameters).fetchall()
    config = CuratorConfig(
        min_quality_score=max(0, options.min_quality_score),
        required_tags=options.required_tags,
        rejected_tags=options.rejected_tags,
    )
    selected: list[sqlite3.Row] = []

    for row in rows:
        if not asset_matches_filters(load_asset_quality(connection, row["id"]), config):
            continue

        selected.append(row)

        if options.limit and len(selected) >= options.limit:
            break

    return selected


def normalize_sync_cursor(value: object) -> str | None:
    text = str(value or "").strip()

    if not text:
        return None

    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("invalid_sync_cursor") from error

    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)

    return parsed.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S")


def build_asset_manifest(
    row: sqlite3.Row,
    connection: sqlite3.Connection,
    cache_root: Path,
) -> tuple[dict[str, Any], list[dict[str, Any]], str | None]:
    asset_id = row["id"]
    file_entries: list[dict[str, Any]] = []
    proxy_sha256: str | None = None

    for role, column in (
        ("proxy", "proxy_path"),
        ("poster", "poster_path"),
        ("thumbnail", "thumbnail_path"),
    ):
        value = row[column]

        if not value:
            if role == "proxy":
                return {}, [], "missing-proxy"
            continue

        path = Path(value)

        if (
            not is_relative_to(path.resolve(), cache_root.resolve())
            or not path.is_file()
        ):
            if role == "proxy":
                return {}, [], "proxy-outside-cache"
            continue

        bundle_path = f"assets/{asset_id}/{path.name}"
        file_sha256 = sha256_file(path)
        file_entries.append(
            {
                "role": role,
                "bundle_path": bundle_path,
                "source_path": str(path),
                "sha256": file_sha256,
                "size": path.stat().st_size,
            }
        )
        if role == "proxy":
            proxy_sha256 = file_sha256

    metadata = retain_verified_proxy_marker(
        sanitize_json(row["metadata_json"]),
        proxy_sha256,
    )

    asset_entry = {
        "id": asset_id,
        "source_hash": row["source_hash"],
        "provider_id": row["provider_id"],
        "title": row["title"],
        "status": row["status"],
        "duration_seconds": row["duration_seconds"],
        "width": row["width"],
        "height": row["height"],
        "fps": row["fps"],
        "video_codec": row["video_codec"],
        "audio_codec": row["audio_codec"],
        "container": row["container"],
        "brightness": row["brightness"],
        "motion": row["motion"],
        "score": row["score"],
        "quality_score": row["quality_score"],
        "analysis_version": row["analysis_version"],
        "analyzed_at": row["analyzed_at"],
        "updated_at": row["updated_at"],
        "fingerprint": row["fingerprint"],
        "duplicate_of": row["duplicate_of"],
        "metadata_json": metadata,
        "analysis": load_analysis_manifest(connection, asset_id),
        "segments": load_segments_manifest(connection, asset_id),
        "tags": load_tags_manifest(connection, asset_id),
        "track_links": load_asset_track_links(connection, asset_id),
    }
    return asset_entry, file_entries, None


def load_analysis_manifest(
    connection: sqlite3.Connection,
    asset_id: str,
) -> dict[str, Any] | None:
    row = connection.execute(
        "SELECT * FROM asset_analysis WHERE asset_id = ?",
        (asset_id,),
    ).fetchone()
    return sanitize_row(row) if row else None


def load_segments_manifest(
    connection: sqlite3.Connection,
    asset_id: str,
) -> list[dict[str, Any]]:
    return [
        sanitize_row(row)
        for row in connection.execute(
            """
            SELECT *
            FROM segments
            WHERE asset_id = ?
            ORDER BY start_seconds ASC
            """,
            (asset_id,),
        ).fetchall()
    ]


def load_tags_manifest(connection: sqlite3.Connection, asset_id: str) -> list[str]:
    rows = connection.execute(
        """
        SELECT tags.label
        FROM tags
        JOIN asset_tags ON asset_tags.tag_id = tags.id
        WHERE asset_tags.asset_id = ?
        ORDER BY tags.label
        """,
        (asset_id,),
    ).fetchall()
    return [str(row["label"]) for row in rows]


def build_import_plan(
    manifest: dict[str, Any],
    database_path: Path,
    conflicts: list[dict[str, str]],
    skipped_assets: list[dict[str, str]],
) -> list[ImportPlanItem]:
    plan: list[ImportPlanItem] = []

    with database_session(database_path) as connection:
        for asset in manifest["assets"]:
            target_id, action = resolve_import_target(connection, asset, conflicts)

            if not target_id:
                skipped_assets.append(
                    {
                        "asset_id": str(asset.get("id", "")),
                        "reason": "unchanged" if action == "unchanged" else "conflict",
                    }
                )
                continue

            plan.append(
                ImportPlanItem(
                    asset=asset,
                    target_id=target_id,
                    action=action,
                    files=list(asset.get("files") or []),
                )
            )

    return plan


def resolve_import_target(
    connection: sqlite3.Connection,
    asset: dict[str, Any],
    conflicts: list[dict[str, str]],
) -> tuple[str | None, str]:
    asset_id = str(asset["id"])
    source_hash = str(asset["source_hash"])
    existing_id = connection.execute(
        "SELECT id, source_hash, metadata_json FROM assets WHERE id = ?",
        (asset_id,),
    ).fetchone()
    existing_hash = connection.execute(
        "SELECT id, source_hash FROM assets WHERE source_hash = ?",
        (source_hash,),
    ).fetchone()

    if existing_id and existing_id["source_hash"] != source_hash:
        conflicts.append(
            {
                "asset_id": asset_id,
                "strategy": "skip-different-source-hash",
                "existing_source_hash": existing_id["source_hash"],
            }
        )
        return None, "conflict"

    if existing_hash and existing_hash["id"] != asset_id:
        conflicts.append(
            {
                "asset_id": asset_id,
                "strategy": "skip-existing-source-hash",
                "existing_asset_id": existing_hash["id"],
            }
        )
        return None, "conflict"

    if existing_id and same_imported_revision(existing_id, asset):
        return None, "unchanged"

    return asset_id, "updated" if existing_id or existing_hash else "created"


def same_imported_revision(existing: sqlite3.Row, asset: dict[str, Any]) -> bool:
    source_updated_at = str(asset.get("updated_at") or "").strip()

    if not source_updated_at:
        return False

    try:
        metadata = json.loads(str(existing["metadata_json"] or "{}"))
    except json.JSONDecodeError:
        return False

    sync = metadata.get("sync") if isinstance(metadata, dict) else None
    return bool(
        isinstance(sync, dict)
        and sync.get("source_asset_id") == asset.get("id")
        and sync.get("source_updated_at") == source_updated_at
    )


def verify_bundle_files(
    bundle: zipfile.ZipFile,
    plan: list[ImportPlanItem],
    stage_root: Path,
    abort_after_assets: int | None,
) -> None:
    imported_assets = 0

    for item in plan:
        abort_if_requested(imported_assets, abort_after_assets)

        for file_entry in item.files:
            bundle_path = str(file_entry["bundle_path"])
            try:
                assert_safe_bundle_path(bundle_path)
            except ValueError as error:
                raise SyncIntegrityError(str(error)) from error

            staged_path = stage_root / bundle_path
            staged_path.parent.mkdir(parents=True, exist_ok=True)
            digest = hashlib.sha256()
            size = 0

            with bundle.open(bundle_path) as source, staged_path.open("wb") as target:
                for chunk in iter(lambda: source.read(1024 * 1024), b""):
                    digest.update(chunk)
                    size += len(chunk)
                    target.write(chunk)

            if digest.hexdigest() != file_entry["sha256"]:
                raise SyncIntegrityError(f"Bundle file hash mismatch: {bundle_path}")

            if size != int(file_entry["size"]):
                raise SyncIntegrityError(f"Bundle file size mismatch: {bundle_path}")

        imported_assets += 1


def copy_staged_files(
    item: ImportPlanItem,
    stage_root: Path,
    cache_root: Path,
) -> None:
    target_root = cache_root / "assets" / item.target_id
    target_root.mkdir(parents=True, exist_ok=True)

    for file_entry in item.files:
        staged = stage_root / str(file_entry["bundle_path"])
        target = target_root / Path(str(file_entry["bundle_path"])).name
        shutil.copy2(staged, target)
        file_entry["target_path"] = str(target)


def upsert_imported_asset(
    connection: sqlite3.Connection,
    item: ImportPlanItem,
    manifest: dict[str, Any],
) -> None:
    asset = item.asset
    provider_id = str(asset["provider_id"])
    ensure_import_provider(connection, provider_id)
    files_by_role = {file_entry["role"]: file_entry for file_entry in item.files}
    proxy_path = imported_file_path(item.target_id, files_by_role.get("proxy"))
    poster_path = imported_file_path(item.target_id, files_by_role.get("poster"))
    thumbnail_path = imported_file_path(item.target_id, files_by_role.get("thumbnail"))
    metadata = retain_verified_proxy_marker(
        dict(asset.get("metadata_json") or {}),
        str(files_by_role.get("proxy", {}).get("sha256") or ""),
    )
    metadata["sync"] = {
        "bundle_id": manifest["bundle_id"],
        "source_asset_id": asset["id"],
        "source_updated_at": asset.get("updated_at"),
        "imported_at": datetime.now(UTC).isoformat(),
    }
    connection.execute(
        """
        INSERT INTO assets (
          id, source_hash, source_path, provider_id, title, status, error_message,
          duration_seconds, width, height, fps, video_codec, audio_codec, container,
          brightness, motion, score, quality_score, analysis_version, analyzed_at,
          fingerprint, duplicate_of,
          proxy_path, poster_path, thumbnail_path, metadata_json, updated_at
        )
        VALUES (
          ?, ?, ?, ?, ?, 'ready', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, NULL, ?, ?, ?, ?, CURRENT_TIMESTAMP
        )
        ON CONFLICT(source_hash) DO UPDATE SET
          source_path = excluded.source_path,
          provider_id = excluded.provider_id,
          title = excluded.title,
          status = 'ready',
          error_message = NULL,
          duration_seconds = excluded.duration_seconds,
          width = excluded.width,
          height = excluded.height,
          fps = excluded.fps,
          video_codec = excluded.video_codec,
          audio_codec = excluded.audio_codec,
          container = excluded.container,
          brightness = excluded.brightness,
          motion = excluded.motion,
          score = excluded.score,
          quality_score = excluded.quality_score,
          analysis_version = excluded.analysis_version,
          analyzed_at = excluded.analyzed_at,
          fingerprint = excluded.fingerprint,
          duplicate_of = NULL,
          proxy_path = excluded.proxy_path,
          poster_path = excluded.poster_path,
          thumbnail_path = excluded.thumbnail_path,
          metadata_json = excluded.metadata_json,
          updated_at = CURRENT_TIMESTAMP
        """,
        (
            item.target_id,
            asset["source_hash"],
            f"bundle:{manifest['bundle_id']}:{asset['id']}",
            provider_id,
            asset["title"],
            asset["duration_seconds"],
            asset["width"],
            asset["height"],
            asset["fps"],
            asset["video_codec"],
            asset["audio_codec"],
            asset["container"],
            asset["brightness"],
            asset["motion"],
            asset["score"],
            asset["quality_score"],
            asset["analysis_version"],
            asset["analyzed_at"],
            asset["fingerprint"],
            proxy_path,
            poster_path,
            thumbnail_path,
            json.dumps(sanitize_value(metadata), sort_keys=True),
        ),
    )
    replace_imported_analysis(connection, item)
    replace_imported_segments(connection, item)
    replace_imported_tags(connection, item)


def retain_verified_proxy_marker(
    metadata: Any,
    expected_proxy_sha256: str | None,
) -> Any:
    if not isinstance(metadata, dict):
        return metadata

    retained = dict(metadata)
    marker_keys = (
        "proxy_frame_rate",
        "proxy_frame_rate_mode",
        "proxy_sha256",
    )
    if not any(key in retained for key in marker_keys):
        return retained

    frame_rate = retained.get("proxy_frame_rate")
    frame_rate_is_valid = (
        isinstance(frame_rate, (int, float))
        and not isinstance(frame_rate, bool)
        and 0 < frame_rate <= 60
    )
    marker_is_valid = (
        frame_rate_is_valid
        and retained.get("proxy_frame_rate_mode") == "cfr"
        and isinstance(retained.get("proxy_sha256"), str)
        and retained.get("proxy_sha256") == expected_proxy_sha256
    )
    if not marker_is_valid:
        for key in marker_keys:
            retained.pop(key, None)

    return retained


def ensure_import_provider(connection: sqlite3.Connection, provider_id: str) -> None:
    connection.execute(
        """
        INSERT OR IGNORE INTO providers (id, name, kind, enabled, config_json)
        VALUES (?, ?, 'imported', 1, '{}')
        """,
        (provider_id, provider_id.title()),
    )


def replace_imported_analysis(
    connection: sqlite3.Connection,
    item: ImportPlanItem,
) -> None:
    analysis = item.asset.get("analysis")

    if not analysis:
        return

    connection.execute(
        """
        INSERT INTO asset_analysis (
          asset_id, version, status, quality_score, loopability_score,
          colorfulness, contrast, edge_density, text_risk, watermark_risk,
          tags_json, flags_json, metadata_json, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(asset_id) DO UPDATE SET
          version = excluded.version,
          status = excluded.status,
          quality_score = excluded.quality_score,
          loopability_score = excluded.loopability_score,
          colorfulness = excluded.colorfulness,
          contrast = excluded.contrast,
          edge_density = excluded.edge_density,
          text_risk = excluded.text_risk,
          watermark_risk = excluded.watermark_risk,
          tags_json = excluded.tags_json,
          flags_json = excluded.flags_json,
          metadata_json = excluded.metadata_json,
          updated_at = CURRENT_TIMESTAMP
        """,
        (
            item.target_id,
            analysis["version"],
            analysis["status"],
            analysis["quality_score"],
            analysis["loopability_score"],
            analysis["colorfulness"],
            analysis["contrast"],
            analysis["edge_density"],
            analysis["text_risk"],
            analysis["watermark_risk"],
            json.dumps(analysis.get("tags_json") or []),
            json.dumps(analysis.get("flags_json") or []),
            json.dumps(sanitize_value(analysis.get("metadata_json") or {})),
        ),
    )


def replace_imported_segments(
    connection: sqlite3.Connection, item: ImportPlanItem
) -> None:
    connection.execute("DELETE FROM segments WHERE asset_id = ?", (item.target_id,))

    for index, segment in enumerate(item.asset.get("segments") or []):
        connection.execute(
            """
            INSERT INTO segments (
              id, asset_id, start_seconds, end_seconds, duration_seconds,
              kind, score, metadata_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                f"{item.target_id}_seg_{index:04d}",
                item.target_id,
                segment["start_seconds"],
                segment["end_seconds"],
                segment["duration_seconds"],
                segment["kind"],
                segment["score"],
                json.dumps(sanitize_value(segment.get("metadata_json") or {})),
            ),
        )


def replace_imported_tags(connection: sqlite3.Connection, item: ImportPlanItem) -> None:
    connection.execute("DELETE FROM asset_tags WHERE asset_id = ?", (item.target_id,))

    for label in item.asset.get("tags") or []:
        tag_id = f"tag_{hashlib.sha1(label.encode('utf-8')).hexdigest()[:16]}"
        connection.execute(
            "INSERT OR IGNORE INTO tags (id, label) VALUES (?, ?)",
            (tag_id, label),
        )
        connection.execute(
            "INSERT OR IGNORE INTO asset_tags (asset_id, tag_id) VALUES (?, ?)",
            (item.target_id, tag_id),
        )


def record_sync_job(
    connection: sqlite3.Connection,
    job_type: str,
    status: str,
    manifest: dict[str, Any],
) -> None:
    payload = {
        "bundle_id": manifest["bundle_id"],
        "schema_version": manifest["schema_version"],
        "asset_count": len(manifest["assets"]),
    }
    connection.execute(
        """
        INSERT INTO jobs (id, type, status, payload_json, completed_at, updated_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        """,
        (
            f"job_{uuid.uuid4().hex}",
            job_type,
            status,
            json.dumps(payload, sort_keys=True),
        ),
    )


def imported_file_path(asset_id: str, file_entry: dict[str, Any] | None) -> str | None:
    if not file_entry:
        return None

    if file_entry.get("target_path"):
        return str(file_entry["target_path"])

    return str(
        Path("cache") / "assets" / asset_id / Path(file_entry["bundle_path"]).name
    )


def abort_if_requested(processed_assets: int, abort_after_assets: int | None) -> None:
    if abort_after_assets is not None and processed_assets >= abort_after_assets:
        raise SyncAborted("Sync aborted by request.")
