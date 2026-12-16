from __future__ import annotations

import hashlib
import json
import shutil
import sqlite3
from dataclasses import asdict
from pathlib import Path

from .analysis import (
    AssetAnalysisResult,
    replace_asset_tags,
    upsert_asset_analysis,
)
from .ingest_models import IngestOptions, IngestResult
from .media_tools import VideoMetadata, VideoStats
from .track_links import upsert_visual_asset_links

def hash_file_or_path(path: Path) -> str:
    if not path.is_file():
        return hashlib.sha256(f"missing:{path}".encode("utf-8")).hexdigest()

    return hash_file(path)


def hash_file(path: Path) -> str:
    digest = hashlib.sha256()

    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)

    return digest.hexdigest()


def cache_paths(cache_root: Path, asset_id: str) -> dict[str, Path]:
    asset_root = cache_root / "assets" / asset_id
    return {
        "root": asset_root,
        "proxy": asset_root / "proxy.mp4",
        "poster": asset_root / "poster.jpg",
        "thumbnail": asset_root / "thumbnail.jpg",
    }


def upsert_asset_ready(
    connection: sqlite3.Connection,
    asset_id: str,
    source_hash: str,
    source_path: Path,
    cached: dict[str, Path],
    metadata: VideoMetadata,
    stats: VideoStats,
    scene_times: list[float],
    score: float,
    fingerprint: str | None,
    analysis: AssetAnalysisResult,
    options: IngestOptions,
    effective_fps: float,
    proxy_frame_rate: float | None = None,
    proxy_sha256: str | None = None,
) -> None:
    payload = {
        "effective_fps": effective_fps,
        "ffprobe": metadata.raw,
        "scene_cut_count": len(scene_times),
        "scene_times": scene_times,
        "analysis": analysis.to_dict(),
        "provider": {
            "id": options.provider_id,
            "source_url": options.source_url,
            "metadata": options.source_metadata or {},
        },
    }
    if proxy_frame_rate is not None or proxy_sha256 is not None:
        if proxy_frame_rate is None or not 0 < proxy_frame_rate <= 60:
            raise ValueError("CFR proxy frame rate must be positive and at most 60 FPS")
        if not isinstance(proxy_sha256, str) or len(proxy_sha256) != 64 or any(
            character not in "0123456789abcdef" for character in proxy_sha256
        ):
            raise ValueError("CFR proxy SHA-256 must be 64 lowercase hexadecimal characters")
        payload.update(
            {
                "proxy_frame_rate": proxy_frame_rate,
                "proxy_frame_rate_mode": "cfr",
                "proxy_sha256": proxy_sha256,
            }
        )
    connection.execute(
        """
        INSERT INTO assets (
          id, source_hash, source_path, provider_id, title, status, error_message,
          duration_seconds, width, height, fps, video_codec, audio_codec, container,
          brightness, motion, score, quality_score, analysis_version, analyzed_at,
          fingerprint, duplicate_of,
          proxy_path, poster_path, thumbnail_path,
          metadata_json, updated_at
        )
        VALUES (
          ?, ?, ?, ?, ?, 'ready', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          CURRENT_TIMESTAMP, ?, NULL, ?, ?, ?, ?, CURRENT_TIMESTAMP
        )
        ON CONFLICT(source_hash) DO UPDATE SET
          source_path = excluded.source_path,
          title = excluded.title,
          status = excluded.status,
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
            asset_id,
            source_hash,
            str(source_path),
            options.provider_id,
            asset_title(source_path, options),
            metadata.duration_seconds,
            metadata.width,
            metadata.height,
            metadata.fps,
            metadata.video_codec,
            metadata.audio_codec,
            metadata.container,
            stats.brightness,
            stats.motion,
            score,
            analysis.quality_score,
            analysis.version,
            fingerprint,
            str(cached["proxy"]),
            str(cached["poster"]),
            str(cached["thumbnail"]),
            json.dumps(payload, sort_keys=True),
        ),
    )


def find_duplicate_asset(
    connection: sqlite3.Connection,
    fingerprint: str | None,
    source_hash: str,
) -> sqlite3.Row | None:
    if not fingerprint:
        return None

    return connection.execute(
        """
        SELECT id, proxy_path, poster_path, thumbnail_path
        FROM assets
        WHERE fingerprint = ?
          AND source_hash != ?
          AND status = 'ready'
        ORDER BY created_at ASC
        LIMIT 1
        """,
        (fingerprint, source_hash),
    ).fetchone()


def mark_asset_duplicate(
    connection: sqlite3.Connection,
    asset_id: str,
    source_hash: str,
    source_path: Path,
    metadata: VideoMetadata,
    stats: VideoStats,
    score: float,
    fingerprint: str | None,
    duplicate: sqlite3.Row,
    analysis: AssetAnalysisResult,
    options: IngestOptions,
) -> IngestResult:
    payload = {
        "ffprobe": metadata.raw,
        "duplicate_of": duplicate["id"],
        "analysis": analysis.to_dict(),
        "provider": {
            "id": options.provider_id,
            "source_url": options.source_url,
            "metadata": options.source_metadata or {},
        },
    }
    connection.execute(
        """
        INSERT INTO assets (
          id, source_hash, source_path, provider_id, title, status, error_message,
          duration_seconds, width, height, fps, video_codec, audio_codec, container,
          brightness, motion, score, quality_score, analysis_version, analyzed_at,
          fingerprint, duplicate_of,
          proxy_path, poster_path, thumbnail_path,
          metadata_json, updated_at
        )
        VALUES (
          ?, ?, ?, ?, ?, 'duplicate', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          CURRENT_TIMESTAMP, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP
        )
        ON CONFLICT(source_hash) DO UPDATE SET
          source_path = excluded.source_path,
          title = excluded.title,
          status = 'duplicate',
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
          duplicate_of = excluded.duplicate_of,
          proxy_path = excluded.proxy_path,
          poster_path = excluded.poster_path,
          thumbnail_path = excluded.thumbnail_path,
          metadata_json = excluded.metadata_json,
          updated_at = CURRENT_TIMESTAMP
        """,
        (
            asset_id,
            source_hash,
            str(source_path),
            options.provider_id,
            asset_title(source_path, options),
            metadata.duration_seconds,
            metadata.width,
            metadata.height,
            metadata.fps,
            metadata.video_codec,
            metadata.audio_codec,
            metadata.container,
            stats.brightness,
            stats.motion,
            score,
            analysis.quality_score,
            analysis.version,
            fingerprint,
            duplicate["id"],
            duplicate["proxy_path"],
            duplicate["poster_path"],
            duplicate["thumbnail_path"],
            json.dumps(payload, sort_keys=True),
        ),
    )
    upsert_asset_analysis(connection, asset_id, analysis)
    replace_asset_tags(
        connection,
        asset_id,
        derive_tags(metadata, stats, analysis, options.provider_id),
    )
    upsert_visual_asset_links(
        connection,
        asset_id=str(duplicate["id"]),
        provider_id=options.provider_id,
        source_metadata=options.source_metadata,
        source_url=options.source_url,
    )

    return IngestResult(
        asset_id=asset_id,
        provider_id=options.provider_id,
        source_path=str(source_path),
        source_url=options.source_url,
        status="duplicate",
        deduped=True,
        proxy_path=duplicate["proxy_path"],
        poster_path=duplicate["poster_path"],
        thumbnail_path=duplicate["thumbnail_path"],
        duration_seconds=metadata.duration_seconds,
        width=metadata.width,
        height=metadata.height,
        score=score,
        fingerprint=fingerprint,
        duplicate_of=duplicate["id"],
    )


def mark_asset_error(
    connection: sqlite3.Connection,
    asset_id: str,
    source_hash: str,
    source_path: Path,
    cached: dict[str, Path],
    message: str,
    *,
    deduped: bool,
    options: IngestOptions,
) -> IngestResult:
    connection.execute(
        """
        INSERT INTO assets (
          id, source_hash, source_path, provider_id, title, status, error_message,
          proxy_path, poster_path, thumbnail_path, metadata_json, updated_at
        )
        VALUES (?, ?, ?, ?, ?, 'error', ?, ?, ?, ?, '{}', CURRENT_TIMESTAMP)
        ON CONFLICT(source_hash) DO UPDATE SET
          source_path = excluded.source_path,
          title = excluded.title,
          status = 'error',
          error_message = excluded.error_message,
          updated_at = CURRENT_TIMESTAMP
        """,
        (
            asset_id,
            source_hash,
            str(source_path),
            options.provider_id,
            asset_title(source_path, options),
            message[:1000],
            str(cached["proxy"]),
            str(cached["poster"]),
            str(cached["thumbnail"]),
        ),
    )

    return IngestResult(
        asset_id=asset_id,
        provider_id=options.provider_id,
        source_path=str(source_path),
        source_url=options.source_url,
        status="error",
        deduped=deduped,
        proxy_path=None,
        poster_path=None,
        thumbnail_path=None,
        duration_seconds=0,
        width=0,
        height=0,
        score=0,
        error_message=message[:1000],
    )


def replace_segments(
    connection: sqlite3.Connection,
    asset_id: str,
    metadata: VideoMetadata,
    scene_times: list[float],
    stats: VideoStats,
) -> None:
    connection.execute("DELETE FROM segments WHERE asset_id = ?", (asset_id,))

    for index, segment in enumerate(build_segments(metadata.duration_seconds, scene_times, stats)):
        connection.execute(
            """
            INSERT INTO segments (
              id, asset_id, start_seconds, end_seconds, duration_seconds,
              kind, score, metadata_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                f"{asset_id}_seg_{index:04d}",
                asset_id,
                segment["start_seconds"],
                segment["end_seconds"],
                segment["duration_seconds"],
                segment["kind"],
                segment["score"],
                json.dumps(segment["metadata"], sort_keys=True),
            ),
        )


def validate_minimum_resolution(
    metadata: VideoMetadata,
    options: IngestOptions,
) -> str | None:
    min_width = max(0, options.min_width)
    min_height = max(0, options.min_height)

    if not min_width and not min_height:
        return None

    if metadata.width >= min_width and metadata.height >= min_height:
        return None

    return (
        f"Video resolution {metadata.width}x{metadata.height} is below "
        f"minimum {min_width}x{min_height}."
    )


def validate_motion_gate(
    stats: VideoStats,
    scene_times: list[float],
    options: IngestOptions,
) -> str | None:
    min_motion = max(0.0, float(options.min_motion))
    min_scene_cuts = max(0, int(options.min_scene_cuts))

    if min_motion <= 0 and min_scene_cuts <= 0:
        return None

    if min_motion > 0 and stats.motion >= min_motion:
        return None

    if min_scene_cuts > 0 and len(scene_times) >= min_scene_cuts:
        return None

    return (
        f"Media motion {stats.motion:.3f} with {len(scene_times)} scene cut(s) "
        f"is below live-action minimum {min_motion:.3f} motion or "
        f"{min_scene_cuts} scene cut(s)."
    )


def asset_title(source_path: Path, options: IngestOptions) -> str:
    metadata = options.source_metadata or {}
    title = metadata.get("title")

    if isinstance(title, str) and title.strip():
        return title.strip()[:240]

    return source_path.stem or source_path.name


def build_segments(
    duration_seconds: float,
    scene_times: list[float],
    stats: VideoStats,
) -> list[dict[str, object]]:
    if duration_seconds <= 0:
        return []

    boundaries = [0.0, *scene_times, duration_seconds]
    segments: list[dict[str, object]] = []

    for start, end in zip(boundaries, boundaries[1:], strict=False):
        for split_start, split_end in split_segment(start, end):
            segment_duration = round(split_end - split_start, 3)

            if segment_duration < 1.0:
                continue

            scene_anchor = is_scene_anchor(split_start, scene_times)
            loop_score = score_segment(
                segment_duration,
                stats,
                scene_anchor=scene_anchor,
                initial_anchor=split_start <= 0.001,
            )
            segments.append(
                {
                    "start_seconds": round(split_start, 3),
                    "end_seconds": round(split_end, 3),
                    "duration_seconds": segment_duration,
                    "kind": "loop_candidate",
                    "score": loop_score,
                    "metadata": {
                        "scene_detected": bool(scene_times),
                        "scene_anchor": scene_anchor,
                        "brightness": stats.brightness,
                        "motion": stats.motion,
                    },
                }
            )

    return segments or [
        {
            "start_seconds": 0,
            "end_seconds": round(duration_seconds, 3),
            "duration_seconds": round(duration_seconds, 3),
            "kind": "loop_candidate",
            "score": score_segment(duration_seconds, stats),
            "metadata": {"fallback": True},
        }
    ]


def split_segment(start: float, end: float) -> list[tuple[float, float]]:
    max_loop = 8.0

    if end - start <= max_loop:
        return [(start, end)]

    chunks: list[tuple[float, float]] = []
    cursor = start

    while cursor < end:
        next_cursor = min(cursor + max_loop, end)
        chunks.append((cursor, next_cursor))
        cursor = next_cursor

    return chunks


def is_scene_anchor(start_seconds: float, scene_times: list[float]) -> bool:
    return any(abs(start_seconds - scene_time) <= 0.08 for scene_time in scene_times)


def upsert_job(
    connection: sqlite3.Connection,
    job_id: str,
    job_type: str,
    status: str,
    asset_id: str | None,
    payload: dict[str, object],
) -> None:
    connection.execute(
        """
        INSERT INTO jobs (id, type, status, asset_id, payload_json, updated_at)
        VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        """,
        (job_id, job_type, status, asset_id, json.dumps(payload, sort_keys=True)),
    )


def complete_job(
    connection: sqlite3.Connection,
    job_id: str,
    status: str,
    asset_id: str,
    error_message: str | None,
) -> None:
    connection.execute(
        """
        UPDATE jobs
        SET status = ?,
            asset_id = ?,
            error_message = ?,
            completed_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (status, asset_id, error_message, job_id),
    )


def score_segment(
    duration_seconds: float,
    stats: VideoStats,
    *,
    scene_anchor: bool = False,
    initial_anchor: bool = False,
) -> float:
    duration_score = 1 - min(1, abs(duration_seconds - 6) / 6)
    motion_score = min(1, stats.motion * 5)
    anchor_bonus = 0.12 if scene_anchor else 0.04 if initial_anchor else 0
    artificial_split_penalty = 0.04 if not scene_anchor and not initial_anchor else 0
    score = duration_score * 0.55 + motion_score * 0.45
    return round(max(0, min(1, score + anchor_bonus - artificial_split_penalty)), 3)


def derive_tags(
    metadata: VideoMetadata,
    stats: VideoStats,
    analysis: AssetAnalysisResult,
    provider_id: str,
) -> list[str]:
    tags = [f"provider-{provider_id}", *analysis.tags]

    if metadata.width and metadata.height:
        tags.append("landscape" if metadata.width >= metadata.height else "portrait")

    tags.append("bright" if stats.brightness >= 0.55 else "dark")
    tags.append("high-motion" if stats.motion >= 0.08 else "low-motion")

    if metadata.duration_seconds <= 10:
        tags.append("short-loop")

    return tags


def results_payload(results: list[IngestResult]) -> list[dict[str, object]]:
    return [asdict(result) for result in results]


def cleanup_asset_cache(cache_root: Path, asset_id: str) -> None:
    shutil.rmtree(cache_root / "assets" / asset_id, ignore_errors=True)
