from __future__ import annotations

from typing import Protocol


MAX_AUTOPILOT_STOCK_PAGE = 100


class CuratorConfigProtocol(Protocol):
    source_metadata: dict[str, object] | None


def stock_page_for_curator(config: CuratorConfigProtocol) -> int:
    metadata = config.source_metadata or {}
    configured_page = int_from_metadata(metadata.get("autopilot_stock_page"))

    if configured_page:
        return configured_page

    attempt = int_from_metadata(
        metadata.get("autopilot_continuation_attempt")
        or metadata.get("pool_attempt")
        or metadata.get("track_query_rotation")
    )

    if not attempt:
        return 1

    return ((attempt - 1) % MAX_AUTOPILOT_STOCK_PAGE) + 1


def int_from_metadata(value: object) -> int | None:
    try:
        candidate = int(float(str(value)))
    except (TypeError, ValueError):
        return None

    return candidate if candidate > 0 else None
