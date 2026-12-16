from __future__ import annotations

import sqlite3
from typing import Protocol


class AssetFilterConfig(Protocol):
    min_quality_score: float
    required_tags: tuple[str, ...]
    rejected_tags: tuple[str, ...]


def count_assets(connection: sqlite3.Connection, status: str) -> int:
    return int(
        connection.execute(
            "SELECT COUNT(*) FROM assets WHERE status = ?",
            (status,),
        ).fetchone()[0]
    )


def count_ready_assets(
    connection: sqlite3.Connection,
    config: AssetFilterConfig,
) -> int:
    if not has_quality_filters(config):
        return count_assets(connection, "ready")

    rows = connection.execute("SELECT id FROM assets WHERE status = 'ready'").fetchall()
    return sum(
        1
        for row in rows
        if asset_matches_filters(load_asset_quality(connection, row["id"]), config)
    )


def has_quality_filters(config: AssetFilterConfig) -> bool:
    return bool(
        config.min_quality_score > 0
        or config.required_tags
        or config.rejected_tags
    )


def load_asset_quality(
    connection: sqlite3.Connection,
    asset_id: str,
) -> dict[str, object]:
    row = connection.execute(
        "SELECT id, quality_score, score FROM assets WHERE id = ?",
        (asset_id,),
    ).fetchone()
    tag_rows = connection.execute(
        """
        SELECT tags.label FROM tags
        JOIN asset_tags ON asset_tags.tag_id = tags.id
        WHERE asset_tags.asset_id = ?
        """,
        (asset_id,),
    ).fetchall()

    if not row:
        return {"asset_id": asset_id, "quality_score": 0, "tags": set()}

    return {
        "asset_id": asset_id,
        "quality_score": float(row["quality_score"] or row["score"] or 0),
        "tags": {tag_row["label"] for tag_row in tag_rows},
    }


def asset_matches_filters(
    asset_quality: dict[str, object],
    config: AssetFilterConfig,
) -> bool:
    quality_score = float(asset_quality.get("quality_score") or 0)
    tags = set(asset_quality.get("tags") or set())
    required_tags = {normalize_tag(tag) for tag in config.required_tags}
    rejected_tags = {normalize_tag(tag) for tag in config.rejected_tags}

    return (
        quality_score >= max(0, config.min_quality_score)
        and required_tags.issubset(tags)
        and not tags.intersection(rejected_tags)
    )


def normalize_tag(tag: str) -> str:
    return tag.strip().lower().replace(" ", "-")
