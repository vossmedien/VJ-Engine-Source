from __future__ import annotations

from typing import Protocol


class CuratorConfigProtocol(Protocol):
    max_candidate_duration_seconds: float
    min_candidate_duration_seconds: float
    source_metadata: dict[str, object] | None


class ProviderCandidateProtocol(Protocol):
    duration_seconds: float | None
    provider_id: str


def candidate_matches_duration(
    candidate: ProviderCandidateProtocol,
    config: CuratorConfigProtocol,
) -> bool:
    duration = candidate.duration_seconds

    if duration is None:
        return True

    if (
        config.min_candidate_duration_seconds > 0
        and duration < config.min_candidate_duration_seconds
    ):
        return False

    max_duration_seconds = provider_max_duration_seconds_for_curator(
        config,
        candidate.provider_id,
        config.max_candidate_duration_seconds,
    )
    return max_duration_seconds <= 0 or duration <= max_duration_seconds


def provider_download_limit_for_curator(
    config: CuratorConfigProtocol,
    provider_id: str,
    default_limit: int,
) -> int:
    configured = provider_positive_number(
        config,
        "autopilot_provider_download_limits",
        provider_id,
    )
    return (
        max(1, min(default_limit, int(configured)))
        if configured is not None
        else default_limit
    )


def provider_max_duration_seconds_for_curator(
    config: CuratorConfigProtocol,
    provider_id: str,
    default_limit: float,
) -> float:
    configured = provider_positive_number(
        config,
        "autopilot_provider_max_duration_seconds",
        provider_id,
    )

    if configured is None:
        return default_limit

    return min(default_limit, configured) if default_limit > 0 else configured


def provider_positive_number(
    config: CuratorConfigProtocol,
    metadata_key: str,
    provider_id: str,
) -> float | None:
    metadata = config.source_metadata or {}
    limits = metadata.get(metadata_key)

    if not isinstance(limits, dict):
        return None

    try:
        value = float(limits.get(provider_id, 0))
    except (TypeError, ValueError):
        return None

    return value if value > 0 else None
