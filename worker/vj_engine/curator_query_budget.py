from __future__ import annotations

from typing import Protocol


DEFAULT_CURATOR_QUERY_LIMIT = 18
MAX_CURATOR_QUERY_LIMIT = 18
MAX_CURATOR_QUERY_PLAN = 72
PROVIDER_RESULT_LIMITS = {
    "pexels": 80,
    "pixabay": 80,
    "youtube": 12,
}


class CuratorConfigProtocol(Protocol):
    source_metadata: dict[str, object] | None


def query_limit_for_curator(config: CuratorConfigProtocol) -> int:
    metadata = config.source_metadata or {}
    configured = positive_int(metadata.get("autopilot_query_limit"))

    if configured is None:
        return DEFAULT_CURATOR_QUERY_LIMIT

    return min(configured, MAX_CURATOR_QUERY_LIMIT)


def query_window_for_curator(
    queries: tuple[str, ...], config: CuratorConfigProtocol
) -> tuple[str, ...]:
    if not queries:
        return ()

    limit = min(len(queries), query_limit_for_curator(config))
    metadata = config.source_metadata or {}
    attempt = positive_int(
        metadata.get("autopilot_continuation_attempt")
        or metadata.get("pool_attempt")
        or metadata.get("track_query_rotation")
    ) or 1
    offset = ((attempt - 1) * limit) % len(queries)

    return tuple(queries[(offset + index) % len(queries)] for index in range(limit))


def result_limit_for_provider(provider_id: str, configured_limit: int) -> int:
    requested = max(1, int(configured_limit or 1))
    maximum = PROVIDER_RESULT_LIMITS.get(provider_id, requested)
    return min(requested, maximum)


def positive_int(value: object) -> int | None:
    try:
        candidate = int(float(str(value)))
    except (TypeError, ValueError):
        return None

    return candidate if candidate > 0 else None
