from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from .database import PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID, YOUTUBE_PROVIDER_ID


FULL_HD_WIDTH = 1920
FULL_HD_HEIGHT = 1080
YOUTUBE_HD_WIDTH = 1280
YOUTUBE_HD_HEIGHT = 720
LOW_STOCK_MOTION = 0.075
VERY_LOW_STOCK_MOTION = 0.055
LOW_STOCK_QUALITY = 0.68
NETWORK_PROVIDER_IDS = {PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID, YOUTUBE_PROVIDER_ID}
STOCK_PROVIDER_IDS = {PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID}


def asset_network_quality_reason(
    row: Mapping[str, Any],
    provider_id: str,
    *,
    allow_low_motion: bool = False,
) -> str | None:
    if provider_id not in NETWORK_PROVIDER_IDS:
        return None

    width = to_float(row.get("width")) or 0
    height = to_float(row.get("height")) or 0

    minimum_width = (
        YOUTUBE_HD_WIDTH if provider_id == YOUTUBE_PROVIDER_ID else FULL_HD_WIDTH
    )
    minimum_height = (
        YOUTUBE_HD_HEIGHT if provider_id == YOUTUBE_PROVIDER_ID else FULL_HD_HEIGHT
    )

    if width < minimum_width or height < minimum_height:
        return "sub-full-hd network asset"

    if provider_id not in STOCK_PROVIDER_IDS or allow_low_motion:
        return None

    motion = to_float(row.get("motion")) or 0
    quality = to_float(row.get("quality_score") or row.get("score")) or 0

    if motion < VERY_LOW_STOCK_MOTION:
        return "very low motion stock asset"

    if motion < LOW_STOCK_MOTION and quality < LOW_STOCK_QUALITY:
        return "weak low-motion stock asset"

    return None


def to_float(value: object) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None
