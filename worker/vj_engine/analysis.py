from __future__ import annotations

import hashlib
import json
import math
import sqlite3
import uuid
from dataclasses import asdict, dataclass
from pathlib import Path
import tempfile
from typing import Any

from .database import database_session
from .media_tools import (
    MediaToolError,
    MediaTools,
    VideoMetadata,
    VideoStats,
    resolve_media_tools,
    sample_video_frames,
)
from .runtime import ensure_runtime_paths


ANALYSIS_VERSION = 1


@dataclass(frozen=True)
class AssetAnalysisResult:
    version: int
    status: str
    quality_score: float
    loopability_score: float
    colorfulness: float
    contrast: float
    edge_density: float
    text_risk: float
    watermark_risk: float
    tags: list[str]
    flags: list[str]
    metadata: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class AnalysisSummary:
    ok: bool
    analyzed_assets: int
    skipped_assets: int
    error_assets: int
    jobs_completed: int
    jobs_error: int
    assets: list[dict[str, Any]]


def analyze_video_asset(
    source_path: Path,
    metadata: VideoMetadata,
    stats: VideoStats,
    scene_times: list[float],
    tools: MediaTools | None = None,
) -> AssetAnalysisResult:
    frames = sample_video_frames(
        source_path,
        metadata.duration_seconds,
        width=48,
        height=27,
        max_frames=12,
        tools=tools,
    )
    colorfulness = mean_metric(frames, frame_colorfulness)
    contrast = mean_metric(frames, frame_contrast)
    edge_density = mean_metric(frames, frame_edge_density)
    corner_density = mean_metric(frames, corner_edge_density)
    test_pattern_score = mean_metric(frames, frame_test_pattern_score)
    loopability_score = score_loopability(frames, metadata.duration_seconds)
    text_risk = risk_text_like(edge_density, contrast, stats.motion)
    watermark_risk = risk_watermark_like(corner_density, stats.motion)
    flags = derive_quality_flags(
        metadata=metadata,
        stats=stats,
        text_risk=text_risk,
        watermark_risk=watermark_risk,
        test_pattern_score=test_pattern_score,
    )
    quality_score = score_quality(
        metadata=metadata,
        stats=stats,
        colorfulness=colorfulness,
        contrast=contrast,
        loopability_score=loopability_score,
        flags=flags,
    )
    tags = derive_analysis_tags(
        metadata=metadata,
        stats=stats,
        colorfulness=colorfulness,
        contrast=contrast,
        loopability_score=loopability_score,
        flags=flags,
    )

    return AssetAnalysisResult(
        version=ANALYSIS_VERSION,
        status="completed",
        quality_score=quality_score,
        loopability_score=loopability_score,
        colorfulness=colorfulness,
        contrast=contrast,
        edge_density=edge_density,
        text_risk=text_risk,
        watermark_risk=watermark_risk,
        tags=tags,
        flags=flags,
        metadata={
            "analysis_mode": "heuristic-local",
            "ml_enabled": False,
            "sampled_frames": len(frames),
            "scene_cut_count": len(scene_times),
            "corner_edge_density": corner_density,
            "test_pattern_score": test_pattern_score,
        },
    )


def basic_analysis_result(metadata: VideoMetadata, stats: VideoStats) -> AssetAnalysisResult:
    quality_score = legacy_score_asset(metadata, stats)
    tags = derive_analysis_tags(
        metadata=metadata,
        stats=stats,
        colorfulness=0,
        contrast=0,
        loopability_score=0,
        flags=[],
    )
    return AssetAnalysisResult(
        version=ANALYSIS_VERSION,
        status="disabled",
        quality_score=quality_score,
        loopability_score=0,
        colorfulness=0,
        contrast=0,
        edge_density=0,
        text_risk=0,
        watermark_risk=0,
        tags=tags,
        flags=[],
        metadata={"analysis_mode": "disabled", "ml_enabled": False},
    )


def upsert_asset_analysis(
    connection: sqlite3.Connection,
    asset_id: str,
    analysis: AssetAnalysisResult,
) -> None:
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
            asset_id,
            analysis.version,
            analysis.status,
            analysis.quality_score,
            analysis.loopability_score,
            analysis.colorfulness,
            analysis.contrast,
            analysis.edge_density,
            analysis.text_risk,
            analysis.watermark_risk,
            json.dumps(analysis.tags, sort_keys=True),
            json.dumps(analysis.flags, sort_keys=True),
            json.dumps(analysis.metadata, sort_keys=True),
        ),
    )
    connection.execute(
        """
        UPDATE assets
        SET score = ?,
            quality_score = ?,
            analysis_version = ?,
            analyzed_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (
            analysis.quality_score,
            analysis.quality_score,
            analysis.version,
            asset_id,
        ),
    )


def replace_asset_tags(
    connection: sqlite3.Connection,
    asset_id: str,
    tags: list[str],
) -> None:
    connection.execute("DELETE FROM asset_tags WHERE asset_id = ?", (asset_id,))

    for label in dedupe_tags(tags):
        tag_id = f"tag_{hashlib.sha1(label.encode('utf-8')).hexdigest()[:16]}"
        connection.execute(
            "INSERT OR IGNORE INTO tags (id, label) VALUES (?, ?)",
            (tag_id, label),
        )
        connection.execute(
            "INSERT OR IGNORE INTO asset_tags (asset_id, tag_id) VALUES (?, ?)",
            (asset_id, tag_id),
        )


def analyze_library(
    data_dir: Path | None = None,
    *,
    limit: int | None = None,
    force: bool = False,
) -> AnalysisSummary:
    runtime_paths = ensure_runtime_paths(data_dir)
    tools = resolve_media_tools()
    analyzed_assets = 0
    skipped_assets = 0
    error_assets = 0
    jobs_completed = 0
    jobs_error = 0
    assets: list[dict[str, Any]] = []

    with database_session(runtime_paths.database) as connection:
        rows = analysis_candidates(connection, limit=limit, force=force)

        for row in rows:
            job_id = f"job_{uuid.uuid4().hex}"
            asset_id = row["id"]
            source_path = Path(row["source_path"])
            upsert_analysis_job(connection, job_id, asset_id, "running", None)

            if not force and row["analysis_version"] == ANALYSIS_VERSION:
                skipped_assets += 1
                complete_analysis_job(connection, job_id, asset_id, "completed", None)
                jobs_completed += 1
                continue

            try:
                analysis = analyze_video_asset(
                    source_path,
                    metadata_from_row(row),
                    stats_from_row(row),
                    scene_times_from_asset(row),
                    tools=tools,
                )
                upsert_asset_analysis(connection, asset_id, analysis)
                replace_asset_tags(connection, asset_id, analysis.tags)
                complete_analysis_job(connection, job_id, asset_id, "completed", None)
                analyzed_assets += 1
                jobs_completed += 1
                assets.append({"asset_id": asset_id, **analysis.to_dict()})
            except (MediaToolError, OSError, ValueError) as error:
                complete_analysis_job(
                    connection,
                    job_id,
                    asset_id,
                    "error",
                    str(error)[:1000],
                )
                error_assets += 1
                jobs_error += 1

    return AnalysisSummary(
        ok=error_assets == 0,
        analyzed_assets=analyzed_assets,
        skipped_assets=skipped_assets,
        error_assets=error_assets,
        jobs_completed=jobs_completed,
        jobs_error=jobs_error,
        assets=assets,
    )


def run_analysis_smoke() -> dict[str, Any]:
    from .ingest import IngestOptions, create_test_video, ingest_files

    with tempfile.TemporaryDirectory() as temporary_directory:
        root = Path(temporary_directory)
        source_dir = root / "sources"
        data_dir = root / "data"
        source_dir.mkdir()
        tools = resolve_media_tools()
        motion = source_dir / "analysis-motion.mp4"
        bars = source_dir / "analysis-bars.mp4"
        create_test_video(motion, pattern="testsrc2", duration_seconds=2.0, tools=tools)
        create_test_video(bars, pattern="smptebars", duration_seconds=1.8, tools=tools)
        ingest_files([motion, bars], IngestOptions(data_dir=data_dir))
        summary = analyze_library(data_dir, force=True)

        with database_session(ensure_runtime_paths(data_dir).database) as connection:
            analysis_count = int(
                connection.execute("SELECT COUNT(*) FROM asset_analysis").fetchone()[0]
            )
            tagged_assets = int(
                connection.execute(
                    "SELECT COUNT(DISTINCT asset_id) FROM asset_tags"
                ).fetchone()[0]
            )
            quality_scores = [
                float(row["quality_score"])
                for row in connection.execute(
                    "SELECT quality_score FROM asset_analysis ORDER BY asset_id"
                ).fetchall()
            ]

        return {
            "ok": True,
            "analysis_count": analysis_count,
            "tagged_assets": tagged_assets,
            "quality_scores": quality_scores,
            "summary": summary_payload(summary),
        }


def analysis_candidates(
    connection: sqlite3.Connection,
    *,
    limit: int | None,
    force: bool,
) -> list[sqlite3.Row]:
    query = """
        SELECT
          assets.*,
          asset_analysis.version AS existing_analysis_version
        FROM assets
        LEFT JOIN asset_analysis ON asset_analysis.asset_id = assets.id
        WHERE assets.status IN ('ready', 'duplicate')
    """

    if not force:
        query += """
          AND (
            asset_analysis.asset_id IS NULL
            OR asset_analysis.version < ?
          )
        """
        parameters: tuple[Any, ...] = (ANALYSIS_VERSION,)
    else:
        parameters = ()

    query += " ORDER BY assets.updated_at DESC"

    if limit and limit > 0:
        query += " LIMIT ?"
        parameters = (*parameters, limit)

    return connection.execute(query, parameters).fetchall()


def metadata_from_row(row: sqlite3.Row) -> VideoMetadata:
    return VideoMetadata(
        duration_seconds=float(row["duration_seconds"] or 0),
        width=int(row["width"] or 0),
        height=int(row["height"] or 0),
        fps=float(row["fps"] or 0),
        video_codec=str(row["video_codec"] or "unknown"),
        audio_codec=str(row["audio_codec"]) if row["audio_codec"] else None,
        container=str(row["container"]) if row["container"] else None,
        raw=safe_json_object(row["metadata_json"]),
    )


def stats_from_row(row: sqlite3.Row) -> VideoStats:
    return VideoStats(
        brightness=float(row["brightness"] or 0),
        motion=float(row["motion"] or 0),
    )


def scene_times_from_asset(row: sqlite3.Row) -> list[float]:
    payload = safe_json_object(row["metadata_json"])
    scene_times = payload.get("scene_times")

    if not isinstance(scene_times, list):
        return []

    return [float(value) for value in scene_times if isinstance(value, int | float)]


def upsert_analysis_job(
    connection: sqlite3.Connection,
    job_id: str,
    asset_id: str,
    status: str,
    error_message: str | None,
) -> None:
    connection.execute(
        """
        INSERT INTO jobs (
          id, type, status, asset_id, payload_json, error_message, updated_at
        )
        VALUES (?, 'analysis', ?, ?, '{}', ?, CURRENT_TIMESTAMP)
        """,
        (job_id, status, asset_id, error_message),
    )


def complete_analysis_job(
    connection: sqlite3.Connection,
    job_id: str,
    asset_id: str,
    status: str,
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


def score_quality(
    *,
    metadata: VideoMetadata,
    stats: VideoStats,
    colorfulness: float,
    contrast: float,
    loopability_score: float,
    flags: list[str],
) -> float:
    duration_score = min(1, metadata.duration_seconds / 8) if metadata.duration_seconds else 0
    resolution_score = min(1, (metadata.width * metadata.height) / (1280 * 720))
    brightness_score = max(0, 1 - abs(stats.brightness - 0.48) * 1.55)
    motion_score = min(1, stats.motion * 6.5)
    penalty = min(0.45, len(flags) * 0.08)
    score = (
        duration_score * 0.15
        + resolution_score * 0.16
        + brightness_score * 0.18
        + motion_score * 0.24
        + colorfulness * 0.1
        + contrast * 0.1
        + loopability_score * 0.07
        - penalty
    )
    if "test-pattern" in flags:
        score = min(score, 0.18)

    return round(clamp01(score), 3)


def legacy_score_asset(metadata: VideoMetadata, stats: VideoStats) -> float:
    duration_score = min(1, metadata.duration_seconds / 8) if metadata.duration_seconds else 0
    resolution_score = min(1, (metadata.width * metadata.height) / (1280 * 720))
    brightness_score = 1 - abs(stats.brightness - 0.5) * 1.2
    motion_score = min(1, stats.motion * 5)
    score = (
        duration_score * 0.2
        + resolution_score * 0.25
        + max(0, brightness_score) * 0.25
        + motion_score * 0.3
    )
    return round(clamp01(score), 3)


def score_loopability(frames: list[bytes], duration_seconds: float) -> float:
    if len(frames) < 2:
        return 0.25 if duration_seconds > 0 else 0

    first = frames[0]
    last = frames[-1]
    difference = sum(abs(left - right) for left, right in zip(first, last, strict=True))
    similarity = 1 - min(1, difference / len(first) / 255 * 1.8)
    duration_fit = 1 - min(1, abs(duration_seconds - 6) / 10)
    return round(clamp01(similarity * 0.7 + duration_fit * 0.3), 3)


def derive_quality_flags(
    *,
    metadata: VideoMetadata,
    stats: VideoStats,
    text_risk: float,
    watermark_risk: float,
    test_pattern_score: float = 0,
) -> list[str]:
    flags: list[str] = []

    if metadata.width < 640 or metadata.height < 360:
        flags.append("low-resolution")
    if metadata.duration_seconds < 1.5:
        flags.append("too-short")
    if stats.brightness < 0.12:
        flags.append("too-dark")
    if stats.brightness > 0.9:
        flags.append("too-bright")
    if stats.motion < 0.015:
        flags.append("static")
    if text_risk >= 0.65:
        flags.append("text-heavy-risk")
    if watermark_risk >= 0.65:
        flags.append("watermark-risk")
    if test_pattern_score >= 0.78 or (
        test_pattern_score >= 0.34 and stats.motion < 0.04
    ):
        flags.append("test-pattern")

    return flags


def derive_analysis_tags(
    *,
    metadata: VideoMetadata,
    stats: VideoStats,
    colorfulness: float,
    contrast: float,
    loopability_score: float,
    flags: list[str],
) -> list[str]:
    tags = ["video", "heuristic-analysis"]

    if metadata.width and metadata.height:
        tags.append("landscape" if metadata.width >= metadata.height else "portrait")

    if stats.brightness < 0.28:
        tags.append("dark")
    elif stats.brightness > 0.72:
        tags.append("bright")
    else:
        tags.append("balanced-light")

    if stats.motion >= 0.12:
        tags.append("high-motion")
    elif stats.motion >= 0.04:
        tags.append("medium-motion")
    else:
        tags.append("low-motion")

    tags.append("colorful" if colorfulness >= 0.2 else "muted-color")

    if contrast >= 0.22:
        tags.append("high-contrast")
    if metadata.duration_seconds <= 10:
        tags.append("short-loop")
    if loopability_score >= 0.58:
        tags.append("loopable")
    if not flags:
        tags.append("party-ready")
    else:
        tags.append("needs-review")
        tags.extend(flags)

    return dedupe_tags(tags)


def dedupe_tags(tags: list[str]) -> list[str]:
    seen: set[str] = set()
    cleaned: list[str] = []

    for tag in tags:
        normalized = tag.strip().lower().replace(" ", "-")

        if normalized and normalized not in seen:
            seen.add(normalized)
            cleaned.append(normalized)

    return cleaned


def mean_metric(frames: list[bytes], metric) -> float:
    if not frames:
        return 0

    return round(sum(metric(frame) for frame in frames) / len(frames), 3)


def frame_colorfulness(frame: bytes) -> float:
    values: list[float] = []

    for index in range(0, len(frame), 3):
        red = frame[index]
        green = frame[index + 1]
        blue = frame[index + 2]
        values.append(abs(red - green) + abs((red + green) / 2 - blue))

    return clamp01((sum(values) / len(values)) / 180) if values else 0


def frame_contrast(frame: bytes) -> float:
    luminance = frame_luminance(frame)

    if not luminance:
        return 0

    mean = sum(luminance) / len(luminance)
    variance = sum((value - mean) ** 2 for value in luminance) / len(luminance)
    return clamp01(math.sqrt(variance) / 96)


def frame_edge_density(frame: bytes) -> float:
    return edge_density_for_region(frame_luminance(frame), width=48, height=27)


def frame_test_pattern_score(frame: bytes) -> float:
    width = 48
    height = 27

    if len(frame) != width * height * 3:
        return 0

    top_color_coverage = quantized_top_color_coverage(frame)
    saturation_ratio = saturated_pixel_ratio(frame)
    uniform_column_ratio = saturated_uniform_column_ratio(frame, width, height)
    score = (
        scaled_threshold_score(top_color_coverage, 0.55, 0.9) * 0.25
        + scaled_threshold_score(saturation_ratio, 0.55, 0.95) * 0.25
        + scaled_threshold_score(uniform_column_ratio, 0.55, 0.95) * 0.5
    )
    return round(clamp01(score), 3)


def corner_edge_density(frame: bytes) -> float:
    luminance = frame_luminance(frame)
    width = 48
    height = 27
    corner_width = 10
    corner_height = 7
    values: list[float] = []

    for x_start, y_start in (
        (0, 0),
        (width - corner_width, 0),
        (0, height - corner_height),
        (width - corner_width, height - corner_height),
    ):
        region = [
            luminance[y * width + x]
            for y in range(y_start, y_start + corner_height)
            for x in range(x_start, x_start + corner_width)
        ]
        values.append(
            edge_density_for_region(region, width=corner_width, height=corner_height)
        )

    return round(sum(values) / len(values), 3) if values else 0


def edge_density_for_region(luminance: list[float], width: int, height: int) -> float:
    if not luminance:
        return 0

    edges = 0
    comparisons = 0

    for y in range(height):
        for x in range(width):
            index = y * width + x

            if x + 1 < width:
                comparisons += 1
                edges += int(abs(luminance[index] - luminance[index + 1]) > 42)

            if y + 1 < height:
                comparisons += 1
                edges += int(abs(luminance[index] - luminance[index + width]) > 42)

    return round(edges / comparisons, 3) if comparisons else 0


def frame_luminance(frame: bytes) -> list[float]:
    return [
        0.2126 * frame[index]
        + 0.7152 * frame[index + 1]
        + 0.0722 * frame[index + 2]
        for index in range(0, len(frame), 3)
    ]


def risk_text_like(edge_density: float, contrast: float, motion: float) -> float:
    return round(clamp01(edge_density * 1.35 + contrast * 0.55 - motion * 1.2), 3)


def risk_watermark_like(corner_density: float, motion: float) -> float:
    return round(clamp01(corner_density * 1.6 - motion * 1.1), 3)


def quantized_top_color_coverage(frame: bytes) -> float:
    buckets: dict[tuple[int, int, int], int] = {}
    pixel_count = len(frame) // 3

    if pixel_count <= 0:
        return 0

    for index in range(0, len(frame), 3):
        bucket = (
            frame[index] // 32,
            frame[index + 1] // 32,
            frame[index + 2] // 32,
        )
        buckets[bucket] = buckets.get(bucket, 0) + 1

    return sum(sorted(buckets.values(), reverse=True)[:8]) / pixel_count


def saturated_pixel_ratio(frame: bytes) -> float:
    pixel_count = len(frame) // 3

    if pixel_count <= 0:
        return 0

    saturated = 0

    for index in range(0, len(frame), 3):
        if pixel_saturation(frame[index], frame[index + 1], frame[index + 2]) >= 0.55:
            saturated += 1

    return saturated / pixel_count


def saturated_uniform_column_ratio(frame: bytes, width: int, height: int) -> float:
    if width <= 0 or height <= 0:
        return 0

    saturated_uniform_columns = 0

    for x_coordinate in range(width):
        pixels = [
            pixel_at(frame, width, x_coordinate, y_coordinate)
            for y_coordinate in range(height)
        ]
        average = tuple(
            sum(pixel[channel] for pixel in pixels) / height
            for channel in range(3)
        )
        channel_deviation = sum(
            sum(abs(pixel[channel] - average[channel]) for channel in range(3)) / 3
            for pixel in pixels
        )
        normalized_deviation = channel_deviation / height / 255

        if (
            normalized_deviation <= 0.12
            and pixel_saturation(*average) >= 0.45
        ):
            saturated_uniform_columns += 1

    return saturated_uniform_columns / width


def pixel_at(
    frame: bytes,
    width: int,
    x_coordinate: int,
    y_coordinate: int,
) -> tuple[int, int, int]:
    index = (y_coordinate * width + x_coordinate) * 3
    return frame[index], frame[index + 1], frame[index + 2]


def pixel_saturation(red: float, green: float, blue: float) -> float:
    maximum = max(red, green, blue)

    if maximum <= 0:
        return 0

    return (maximum - min(red, green, blue)) / maximum


def scaled_threshold_score(value: float, low: float, high: float) -> float:
    if high <= low:
        return 0

    return clamp01((value - low) / (high - low))


def safe_json_object(value: object) -> dict[str, Any]:
    if not isinstance(value, str) or not value:
        return {}

    try:
        payload = json.loads(value)
    except json.JSONDecodeError:
        return {}

    return payload if isinstance(payload, dict) else {}


def clamp01(value: float) -> float:
    if not math.isfinite(value):
        return 0

    return max(0, min(1, value))


def summary_payload(summary: AnalysisSummary) -> dict[str, Any]:
    return asdict(summary)
