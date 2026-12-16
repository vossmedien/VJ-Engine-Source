from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping
from typing import Any

from .party_asset_quality import LOW_STOCK_MOTION, STOCK_PROVIDER_IDS


HUMAN_VISUAL_TERMS = (
    "audience",
    "clubbers",
    "crowd",
    "dancer",
    "dancers",
    "dancing",
    "friends",
    "group",
    "people",
    "person",
    "woman",
    "women",
    "man",
    "men",
)
STOCK_LIGHTING_FALSE_POSITIVES = {"test-pattern", "too-dark"}


def blocking_party_tags(
    row: Mapping[str, Any],
    tags: Iterable[str],
    blocking_tags: set[str],
) -> list[str]:
    blocked = set(tags).intersection(blocking_tags)
    if stock_human_motion_is_clear(row):
        blocked.difference_update(STOCK_LIGHTING_FALSE_POSITIVES)
    return sorted(blocked)


def stock_human_motion_is_clear(row: Mapping[str, Any]) -> bool:
    if str(row.get("provider_id") or "") not in STOCK_PROVIDER_IDS:
        return False
    if to_float(row.get("motion")) < LOW_STOCK_MOTION:
        return False
    text = asset_search_text(row)
    return any(re.search(rf"\b{re.escape(term)}\b", text) for term in HUMAN_VISUAL_TERMS)


def asset_search_text(row: Mapping[str, Any]) -> str:
    metadata = safe_object(row.get("metadata_json"))
    provider = metadata.get("provider")
    provider_metadata = provider.get("metadata") if isinstance(provider, dict) else {}
    values = [row.get("title")]
    if isinstance(provider_metadata, dict):
        values.extend(
            provider_metadata.get(key) for key in ("title", "description", "tags")
        )
    return " ".join(str(value or "").lower() for value in values)


def safe_object(value: object) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    try:
        parsed = json.loads(str(value or "{}"))
    except (TypeError, ValueError, json.JSONDecodeError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def to_float(value: object) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0
