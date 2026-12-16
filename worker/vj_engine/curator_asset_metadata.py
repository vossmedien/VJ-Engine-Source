from __future__ import annotations

import json
import sqlite3

from .track_links import upsert_visual_asset_links, visual_asset_link_allowed


def merge_asset_source_metadata(
    connection: sqlite3.Connection,
    asset_id: str,
    source_metadata: dict[str, object] | None,
) -> bool:
    if not source_metadata:
        return True

    row = connection.execute(
        "SELECT duplicate_of, metadata_json, provider_id FROM assets WHERE id = ?",
        (asset_id,),
    ).fetchone()
    if not row:
        return False

    target_asset_id = str(row["duplicate_of"] or asset_id)
    if target_asset_id != asset_id:
        row = connection.execute(
            "SELECT metadata_json, provider_id FROM assets WHERE id = ?",
            (target_asset_id,),
        ).fetchone()
        if not row:
            return False

    if not visual_asset_link_allowed(
        connection,
        target_asset_id,
        source_metadata,
    ):
        return False

    metadata = safe_metadata_object(row["metadata_json"])
    provider = safe_metadata_object(metadata.get("provider"))
    provider_metadata = safe_metadata_object(provider.get("metadata"))
    provider["metadata"] = {**provider_metadata, **source_metadata}
    metadata["provider"] = provider
    connection.execute(
        """
        UPDATE assets SET metadata_json = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (json.dumps(metadata, sort_keys=True), target_asset_id),
    )
    upsert_visual_asset_links(
        connection,
        asset_id=target_asset_id,
        provider_id=str(row["provider_id"]),
        source_metadata=source_metadata,
    )
    return True


def safe_metadata_object(value: object) -> dict[str, object]:
    if isinstance(value, dict):
        return dict(value)
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return {}
        return dict(parsed) if isinstance(parsed, dict) else {}
    return {}
