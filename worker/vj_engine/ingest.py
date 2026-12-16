from __future__ import annotations

import sqlite3
import tempfile
import uuid
from dataclasses import asdict
from pathlib import Path
from typing import Any

from .analysis import (
    analyze_video_asset,
    basic_analysis_result,
    replace_asset_tags,
    upsert_asset_analysis,
)
from .database import database_session, migrate_database
from .ingest_lock import asset_ingest_lock
from .ingest_models import IngestOptions, IngestResult
from .ingest_support import (
    build_segments,
    cache_paths,
    complete_job,
    derive_tags,
    find_duplicate_asset,
    hash_file,
    hash_file_or_path,
    mark_asset_duplicate,
    mark_asset_error,
    replace_segments,
    results_payload,
    upsert_asset_ready,
    upsert_job,
    validate_minimum_resolution,
    validate_motion_gate,
)
from .media_tools import (
    MediaToolError,
    detect_scene_cuts,
    extract_frame,
    media_tools_payload,
    probe_video,
    resolve_media_tools,
    sample_video_fingerprint,
    sample_effective_fps,
    sample_video_stats,
    transcode_proxy,
)
from .runtime import ensure_runtime_paths
from .track_links import upsert_visual_asset_links


def migrate_library(data_dir: Path | None = None) -> dict[str, object]:
    paths = ensure_runtime_paths(data_dir)

    with database_session(paths.database) as connection:
        migrate_database(connection)
        tables = [
            row["name"]
            for row in connection.execute(
                """
                SELECT name
                FROM sqlite_master
                WHERE type = 'table'
                ORDER BY name
                """
            )
        ]

    return {"database": paths.database, "tables": tables}


def ingest_files(paths: list[Path], options: IngestOptions | None = None) -> list[IngestResult]:
    selected_options = options or IngestOptions()
    runtime_paths = ensure_runtime_paths(selected_options.data_dir)
    tools = resolve_media_tools()
    results: list[IngestResult] = []

    for input_path in paths:
        source_path = input_path.expanduser().resolve()
        asset_id = f"asset_{hash_file_or_path(source_path)[:24]}"
        with asset_ingest_lock(Path(runtime_paths.cache), asset_id):
            with database_session(runtime_paths.database) as connection:
                results.append(
                    ingest_file(
                        input_path,
                        connection=connection,
                        cache_root=Path(runtime_paths.cache),
                        options=selected_options,
                        tools=tools,
                    )
                )

    return results


def ingest_file(
    input_path: Path,
    *,
    connection: sqlite3.Connection,
    cache_root: Path,
    options: IngestOptions,
    tools: Any,
) -> IngestResult:
    source_path = input_path.expanduser().resolve()
    source_hash = hash_file_or_path(source_path)
    asset_id = f"asset_{source_hash[:24]}"
    job_id = f"job_{uuid.uuid4().hex}"
    cached = cache_paths(cache_root, asset_id)
    existing = connection.execute(
        """
        SELECT
          id, status, proxy_path, poster_path, thumbnail_path,
          duration_seconds, width, height, score, fingerprint, duplicate_of
        FROM assets
        WHERE source_hash = ?
        """,
        (source_hash,),
    ).fetchone()
    deduped = existing is not None

    upsert_job(connection, job_id, "ingest", "running", None, {"source_path": str(source_path)})
    connection.commit()
    if existing and existing["status"] in {"ready", "duplicate"}:
        link_asset_id = str(existing["duplicate_of"] or existing["id"] or asset_id)
        upsert_visual_asset_links(
            connection,
            asset_id=link_asset_id,
            provider_id=options.provider_id,
            source_metadata=options.source_metadata,
            source_url=options.source_url,
        )
        complete_job(connection, job_id, "completed", asset_id, None)
        return IngestResult(
            asset_id=asset_id,
            provider_id=options.provider_id,
            source_path=str(source_path),
            source_url=options.source_url,
            status=existing["status"],
            deduped=True,
            proxy_path=existing["proxy_path"],
            poster_path=existing["poster_path"],
            thumbnail_path=existing["thumbnail_path"],
            duration_seconds=float(existing["duration_seconds"] or 0),
            width=int(existing["width"] or 0),
            height=int(existing["height"] or 0),
            score=float(existing["score"] or 0),
            fingerprint=existing["fingerprint"],
            duplicate_of=existing["duplicate_of"],
        )

    if not source_path.is_file():
        result = mark_asset_error(
            connection,
            asset_id,
            source_hash,
            source_path,
            cached,
            "Source file does not exist.",
            deduped=deduped,
            options=options,
        )
        complete_job(connection, job_id, "error", asset_id, result.error_message)
        return result

    try:
        metadata = probe_video(source_path, tools)
        resolution_error = validate_minimum_resolution(metadata, options)

        if resolution_error:
            result = mark_asset_error(
                connection,
                asset_id,
                source_hash,
                source_path,
                cached,
                resolution_error,
                deduped=deduped,
                options=options,
            )
            complete_job(connection, job_id, "error", asset_id, result.error_message)
            return result

        stats = sample_video_stats(source_path, metadata.duration_seconds, tools)
        effective_fps = sample_effective_fps(
            source_path,
            metadata.duration_seconds,
            metadata.fps,
            tools,
        )
        fingerprint = sample_video_fingerprint(source_path, metadata.duration_seconds, tools)
        scene_times = (
            detect_scene_cuts(source_path, metadata.duration_seconds, tools)
            if options.scene_detection
            else []
        )
        motion_error = validate_motion_gate(stats, scene_times, options)

        if motion_error:
            result = mark_asset_error(
                connection,
                asset_id,
                source_hash,
                source_path,
                cached,
                motion_error,
                deduped=deduped,
                options=options,
            )
            complete_job(connection, job_id, "error", asset_id, result.error_message)
            return result

        analysis = (
            analyze_video_asset(source_path, metadata, stats, scene_times, tools=tools)
            if options.analyze
            else basic_analysis_result(metadata, stats)
        )
        score = analysis.quality_score
        duplicate = find_duplicate_asset(connection, fingerprint, source_hash)

        if duplicate:
            result = mark_asset_duplicate(
                connection,
                asset_id,
                source_hash,
                source_path,
                metadata,
                stats,
                score,
                fingerprint,
                duplicate,
                analysis,
                options,
            )
            complete_job(connection, job_id, "completed", asset_id, None)
            return result

        proxy_frame_rate: float | None = None
        proxy_sha256: str | None = None
        if options.transcode:
            transcode_proxy(source_path, cached["proxy"], metadata, tools)
            generated_proxy = probe_video(cached["proxy"], tools)
            proxy_frame_rate = generated_proxy.fps
            if not 0 < proxy_frame_rate <= 60:
                raise MediaToolError(
                    "Generated CFR proxy frame rate must be positive and at most 60 FPS: "
                    f"{proxy_frame_rate}"
                )
            proxy_sha256 = hash_file(cached["proxy"])

        frame_at = min(max(metadata.duration_seconds * 0.33, 0), 2)

        if options.poster and (not cached["poster"].is_file() or not deduped):
            extract_frame(source_path, cached["poster"], 640, frame_at, tools)

        if options.poster and (not cached["thumbnail"].is_file() or not deduped):
            extract_frame(source_path, cached["thumbnail"], 180, frame_at, tools)

        tags = derive_tags(metadata, stats, analysis, options.provider_id)

        upsert_asset_ready(
            connection,
            asset_id,
            source_hash,
            source_path,
            cached,
            metadata,
            stats,
            scene_times,
            score,
            fingerprint,
            analysis,
            options,
            effective_fps,
            proxy_frame_rate,
            proxy_sha256,
        )
        replace_segments(connection, asset_id, metadata, scene_times, stats)
        upsert_asset_analysis(connection, asset_id, analysis)
        replace_asset_tags(connection, asset_id, tags)
        upsert_visual_asset_links(
            connection,
            asset_id=asset_id,
            provider_id=options.provider_id,
            source_metadata=options.source_metadata,
            source_url=options.source_url,
        )
        complete_job(connection, job_id, "completed", asset_id, None)

        return IngestResult(
            asset_id=asset_id,
            provider_id=options.provider_id,
            source_path=str(source_path),
            source_url=options.source_url,
            status="ready",
            deduped=deduped,
            proxy_path=str(cached["proxy"]),
            poster_path=str(cached["poster"]),
            thumbnail_path=str(cached["thumbnail"]),
            duration_seconds=metadata.duration_seconds,
            width=metadata.width,
            height=metadata.height,
            score=score,
            fingerprint=fingerprint,
        )
    except (MediaToolError, OSError, ValueError) as error:
        result = mark_asset_error(
            connection,
            asset_id,
            source_hash,
            source_path,
            cached,
            str(error),
            deduped=deduped,
            options=options,
        )
        complete_job(connection, job_id, "error", asset_id, result.error_message)
        return result


def run_ingest_smoke() -> dict[str, object]:
    with tempfile.TemporaryDirectory() as temporary_directory:
        root = Path(temporary_directory)
        source_dir = root / "sources"
        data_dir = root / "data"
        source_dir.mkdir()
        valid_a = source_dir / "testsrc-a.mp4"
        valid_b = source_dir / "color-b.mp4"
        invalid = source_dir / "invalid.mp4"
        tools = resolve_media_tools()

        create_test_video(valid_a, pattern="testsrc2", duration_seconds=2.0, tools=tools)
        create_test_video(valid_b, pattern="smptebars", duration_seconds=1.6, tools=tools)
        invalid.write_bytes(b"not a video")

        results = ingest_files(
            [valid_a, valid_b, invalid, valid_a],
            IngestOptions(data_dir=data_dir),
        )

        migrated = migrate_library(data_dir)

        with database_session(Path(migrated["database"])) as connection:
            asset_count = connection.execute("SELECT COUNT(*) FROM assets").fetchone()[0]
            ready_count = connection.execute(
                "SELECT COUNT(*) FROM assets WHERE status = 'ready'"
            ).fetchone()[0]
            error_count = connection.execute(
                "SELECT COUNT(*) FROM assets WHERE status = 'error'"
            ).fetchone()[0]
            segment_count = connection.execute("SELECT COUNT(*) FROM segments").fetchone()[0]
            completed_jobs = connection.execute(
                "SELECT COUNT(*) FROM jobs WHERE status = 'completed'"
            ).fetchone()[0]
            error_jobs = connection.execute(
                "SELECT COUNT(*) FROM jobs WHERE status = 'error'"
            ).fetchone()[0]

        return {
            "ok": True,
            "tools": media_tools_payload(),
            "database": migrated["database"],
            "asset_count": asset_count,
            "ready_count": ready_count,
            "error_count": error_count,
            "segment_count": segment_count,
            "completed_jobs": completed_jobs,
            "error_jobs": error_jobs,
            "results": [asdict(result) for result in results],
        }


def create_test_video(
    output_path: Path,
    *,
    pattern: str,
    duration_seconds: float,
    tools: Any,
) -> None:
    from .media_tools import run_command

    output_path.parent.mkdir(parents=True, exist_ok=True)
    run_command(
        [
            str(tools.ffmpeg),
            "-hide_banner",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"{pattern}=size=320x180:rate=30",
            "-t",
            f"{duration_seconds:.3f}",
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-crf",
            "26",
            str(output_path),
        ],
        timeout_seconds=60,
    )
