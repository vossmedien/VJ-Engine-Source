from __future__ import annotations

import sqlite3
from typing import Protocol

from .curator_asset_metadata import merge_asset_source_metadata, safe_metadata_object
from .curator_asset_quality import (
    AssetFilterConfig,
    asset_matches_filters,
    load_asset_quality,
)
from .curator_filters import STOCK_PROVIDER_IDS, candidate_is_excluded_by_keywords
from .curator_state import (
    CuratorSummaryProtocol,
    append_ready_asset_id,
    count_candidate_status,
)
from .providers import ProviderCandidate
from .query_planner import build_query_plan
from .track_links import (
    collect_track_ids,
    resolve_first_canonical_track_id,
    visual_asset_link_allowed,
)


class CuratorFallbackConfig(AssetFilterConfig, Protocol):
    style: str
    min_candidate_duration_seconds: float
    max_candidate_duration_seconds: float
    provider_ids: tuple[str, ...]
    source_metadata: dict[str, object] | None


def prefer_ready_library_asset(config: CuratorFallbackConfig) -> bool:
    metadata = config.source_metadata or {}
    return bool(metadata.get("prefer_ready_library_asset"))


def append_fallback_ready_asset(
    connection: sqlite3.Connection,
    summary: CuratorSummaryProtocol,
    config: CuratorFallbackConfig,
) -> str | None:
    if summary.ready_asset_ids or not source_metadata_has_track_id(config):
        return None

    asset_id = fallback_ready_asset_id(connection, config)
    if not asset_id:
        count_candidate_status(summary, "no-fallback-ready")
        return None

    metadata = dict(config.source_metadata or {})
    metadata["track_links"] = fallback_track_links(metadata.get("track_links"))
    if not merge_asset_source_metadata(connection, asset_id, metadata):
        count_candidate_status(summary, "reuse-limited")
        return None
    append_ready_asset_id(summary, asset_id)
    count_candidate_status(summary, "fallback-ready")
    return asset_id


def fallback_track_links(value: object) -> list[dict[str, object]]:
    if not isinstance(value, list):
        return []
    return [
        {**link, "source": "library-fallback", "matchScore": 0.45}
        for link in value
        if isinstance(link, dict)
    ]


def source_metadata_has_track_id(config: CuratorFallbackConfig) -> bool:
    return bool(config.source_metadata and collect_track_ids(config.source_metadata))


def fallback_ready_asset_id(
    connection: sqlite3.Connection,
    config: CuratorFallbackConfig,
) -> str | None:
    conditions = ["assets.status = 'ready'", "assets.duplicate_of IS NULL"]
    params: list[object] = []
    excluded_ids = excluded_asset_ids(config.source_metadata)

    if config.min_candidate_duration_seconds > 0:
        conditions.append("assets.duration_seconds >= ?")
        params.append(config.min_candidate_duration_seconds)
    if config.max_candidate_duration_seconds > 0:
        conditions.append("assets.duration_seconds <= ?")
        params.append(config.max_candidate_duration_seconds)

    provider_ids = tuple(provider_id for provider_id in config.provider_ids if provider_id)
    if provider_ids:
        placeholders = ", ".join("?" for _ in provider_ids)
        conditions.append(f"assets.provider_id IN ({placeholders})")
        params.extend(provider_ids)
    else:
        placeholders = ", ".join("?" for _ in STOCK_PROVIDER_IDS)
        conditions.append(f"assets.provider_id NOT IN ({placeholders})")
        params.extend(sorted(STOCK_PROVIDER_IDS))

    if excluded_ids:
        placeholders = ", ".join("?" for _ in excluded_ids)
        conditions.append(f"assets.id NOT IN ({placeholders})")
        params.extend(excluded_ids)

    track_ids = requested_canonical_track_ids(connection, config.source_metadata)
    if track_ids:
        placeholders = ", ".join("?" for _ in track_ids)
        conditions.append(
            "NOT EXISTS (SELECT 1 FROM visual_asset_links AS current_links "
            "WHERE current_links.asset_id = assets.id "
            f"AND current_links.canonical_track_id IN ({placeholders}))"
        )
        params.extend(track_ids)

    rows = fallback_asset_rows(connection, conditions, params)
    plan = build_query_plan(config.style)
    negative_keywords = plan.negative_keywords
    quality_style = f"{plan.style}|{config.style}"

    for row in rows:
        candidate = ProviderCandidate(
            provider_id=str(row["provider_id"]),
            external_id=str(row["id"]),
            title=str(row["title"] or ""),
            url=str(row["source_path"] or ""),
            raw=safe_metadata_object(row["metadata_json"]),
        )
        if candidate_is_excluded_by_keywords(
            candidate,
            negative_keywords,
            quality_style,
        ):
            continue
        if visual_asset_link_allowed(
            connection,
            str(row["id"]),
            config.source_metadata,
        ) and asset_matches_filters(load_asset_quality(connection, row["id"]), config):
            return str(row["id"])
    return None


def fallback_asset_rows(
    connection: sqlite3.Connection,
    conditions: list[str],
    params: list[object],
) -> list[sqlite3.Row]:
    return connection.execute(
        f"""
        SELECT assets.id, assets.provider_id, assets.title, assets.source_path,
          assets.metadata_json, assets.quality_score, assets.score, assets.motion,
          COUNT(visual_asset_links.asset_id) AS link_count
        FROM assets
        LEFT JOIN visual_asset_links ON visual_asset_links.asset_id = assets.id
        WHERE {" AND ".join(conditions)}
        GROUP BY assets.id
        ORDER BY link_count ASC, max(assets.quality_score, assets.score) DESC,
          assets.motion DESC, assets.updated_at DESC
        LIMIT 80
        """,
        tuple(params),
    ).fetchall()


def requested_canonical_track_ids(
    connection: sqlite3.Connection,
    source_metadata: dict[str, object] | None,
) -> tuple[str, ...]:
    track_ids = collect_track_ids(source_metadata or {})
    return tuple(
        dict.fromkeys(
            resolve_first_canonical_track_id(connection, [track_id])
            for track_id in track_ids
        )
    )


def excluded_asset_ids(source_metadata: dict[str, object] | None) -> tuple[str, ...]:
    raw = (source_metadata or {}).get("excluded_asset_ids")
    if not isinstance(raw, list | tuple):
        return ()
    return tuple(
        dict.fromkeys(
            str(asset_id).strip()
            for asset_id in raw
            if str(asset_id).strip()
        )
    )
