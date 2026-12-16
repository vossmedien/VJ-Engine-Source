from __future__ import annotations

import json
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .curator_filters import (
    candidate_is_excluded_by_keywords,
    candidate_matches_required_content,
)
from .database import (
    PEXELS_PROVIDER_ID,
    PIXABAY_PROVIDER_ID,
    YOUTUBE_PROVIDER_ID,
    database_session,
)
from .party_quality import candidate_party_quality_decision
from .providers import ProviderCandidate
from .providers.base import provider_candidate_id
from .providers.stock import PexelsProvider, PixabayProvider, StockProviderConfig
from .providers.youtube import YouTubeProvider
from .provider_readiness import (
    configured_env_key,
    hard_gate_error,
    sanitize_error,
)
from .query_planner import build_query_plan


@dataclass(frozen=True)
class DiscoveryAuditCase:
    category: str
    candidate: ProviderCandidate
    expected_status: str


@dataclass(frozen=True)
class LiveDiscoveryAuditOptions:
    query: str = "club dance floor crowd"
    limit: int = 5
    page: int = 1
    provider_ids: tuple[str, ...] = field(
        default_factory=lambda: (
            YOUTUBE_PROVIDER_ID,
            PEXELS_PROVIDER_ID,
            PIXABAY_PROVIDER_ID,
        )
    )


@dataclass(frozen=True)
class StoredDiscoveryAuditOptions:
    style: str = "techno,crowd,dancer,rave,retro,footage"
    apply: bool = False
    sample_limit: int = 50


STORED_ACCEPTED_STATUSES = ("ready", "selected")
STORED_REJECTED_STATUSES = ("rejected", "off-topic", "user-rejected")


def run_discovery_audit_smoke() -> dict[str, object]:
    with tempfile.TemporaryDirectory() as temporary_directory:
        data_dir = Path(temporary_directory) / "data"
        return discovery_audit_report(data_dir)


def discovery_audit_report(data_dir: Path | None = None) -> dict[str, object]:
    plan = build_query_plan("techno,crowd,dancer,rave,retro,footage")
    cases = discovery_audit_cases()
    results = [
        evaluate_discovery_case(case, plan.style, plan.negative_keywords)
        for case in cases
    ]
    assert_expected_results(results)
    database_status_counts = persist_audit_results(data_dir, results)
    totals = build_totals(results)

    return {
        "ok": True,
        "style": plan.style,
        "negativeKeywordCount": len(plan.negative_keywords),
        "sampleCount": len(results),
        "totals": totals,
        "databaseStatusCounts": database_status_counts,
        "categories": {
            result["category"]: {
                "accepted": result["accepted"],
                "reason": result["reason"],
                "signals": result["signals"],
                "status": result["status"],
            }
            for result in results
        },
        "acceptedSamples": [
            sample_summary(result)
            for result in results
            if result["accepted"]
        ],
        "rejectedSamples": [
            sample_summary(result)
            for result in results
            if not result["accepted"]
        ],
    }


def live_discovery_audit_report(
    data_dir: Path | None = None,
    options: LiveDiscoveryAuditOptions | None = None,
    *,
    providers: dict[str, Any] | None = None,
) -> dict[str, object]:
    opts = options or LiveDiscoveryAuditOptions()
    plan = build_query_plan("techno,crowd,dancer,rave,retro,footage")
    provider_overrides = providers or {}
    provider_results: list[dict[str, object]] = []
    audited_results: list[dict[str, Any]] = []

    for provider_id in opts.provider_ids:
        provider_result, candidates = search_live_provider(
            provider_id,
            opts,
            provider_overrides.get(provider_id),
        )
        provider_results.append(provider_result)
        audited_results.extend(
            evaluate_discovery_candidate(
                candidate,
                plan.style,
                plan.negative_keywords,
                category=f"live_{provider_id}",
            )
            for candidate in candidates
        )

    database_status_counts = persist_audit_results(data_dir, audited_results)
    totals = build_totals(audited_results)
    sampled_provider_ids = [
        str(result["id"])
        for result in provider_results
        if int(result.get("candidateCount", 0)) > 0
    ]
    unsampled_provider_ids = [
        provider_id
        for provider_id in opts.provider_ids
        if provider_id not in set(sampled_provider_ids)
    ]
    blocked_provider_ids = [
        str(result["id"])
        for result in provider_results
        if result.get("status") == "blocked"
    ]

    return {
        "ok": (
            not unsampled_provider_ids
            and not blocked_provider_ids
            and int(totals.get("accepted", 0)) > 0
        ),
        "liveRequested": True,
        "query": opts.query,
        "limit": opts.limit,
        "page": opts.page,
        "style": plan.style,
        "negativeKeywordCount": len(plan.negative_keywords),
        "providers": provider_results,
        "sampledProviderIds": sampled_provider_ids,
        "unsampledProviderIds": unsampled_provider_ids,
        "blockedProviderIds": blocked_provider_ids,
        "totals": totals,
        "databaseStatusCounts": database_status_counts,
        "acceptedSamples": [
            sample_summary(result)
            for result in audited_results
            if result["accepted"]
        ],
        "rejectedSamples": [
            sample_summary(result)
            for result in audited_results
            if not result["accepted"]
        ],
    }


def stored_discovery_audit_report(
    data_dir: Path | None = None,
    options: StoredDiscoveryAuditOptions | None = None,
) -> dict[str, object]:
    opts = options or StoredDiscoveryAuditOptions()
    plan = build_query_plan(opts.style)
    database_path = (data_dir or Path.cwd() / "data") / "library.sqlite3"
    audited: list[dict[str, Any]] = []

    with database_session(database_path) as connection:
        rows = connection.execute(
            """
            SELECT provider_id, external_id, title, url, status, metadata_json
            FROM provider_candidates
            WHERE status IN ('ready', 'selected', 'rejected', 'off-topic', 'user-rejected')
            ORDER BY provider_id, status, external_id
            """
        ).fetchall()

        for row in rows:
            candidate = stored_provider_candidate(row)
            result = evaluate_discovery_candidate(
                candidate,
                plan.style,
                plan.negative_keywords,
                category=f"stored_{row['status']}",
            )
            expected_accepted = str(row["status"]) in STORED_ACCEPTED_STATUSES
            current_accepted = bool(result["accepted"])
            audited.append(
                {
                    **result,
                    "storedStatus": str(row["status"]),
                    "expectedAccepted": expected_accepted,
                    "agreement": expected_accepted == current_accepted,
                    "stalePositive": expected_accepted and not current_accepted,
                    "conservativeReject": not expected_accepted and current_accepted,
                }
            )

        stale_positives = [result for result in audited if result["stalePositive"]]
        applied_count = 0

        if opts.apply:
            for result in stale_positives:
                update_stored_candidate_audit(connection, result)
                applied_count += 1

    stale_positive_count = sum(1 for result in audited if result["stalePositive"])
    conservative_reject_count = sum(
        1 for result in audited if result["conservativeReject"]
    )
    remaining_stale_positive_count = max(0, stale_positive_count - applied_count)
    sample_limit = max(1, min(opts.sample_limit, 200))

    return {
        "ok": remaining_stale_positive_count == 0,
        "applied": opts.apply,
        "appliedCount": applied_count,
        "style": plan.style,
        "sampleCount": len(audited),
        "acceptedLabelCount": sum(
            1 for result in audited if result["expectedAccepted"]
        ),
        "rejectedLabelCount": sum(
            1 for result in audited if not result["expectedAccepted"]
        ),
        "stalePositiveCount": stale_positive_count,
        "remainingStalePositiveCount": remaining_stale_positive_count,
        "conservativeRejectCount": conservative_reject_count,
        "providerCounts": stored_provider_counts(audited),
        "stalePositiveSamples": [
            stored_sample_summary(result)
            for result in audited
            if result["stalePositive"]
        ][:sample_limit],
        "conservativeRejectSamples": [
            stored_sample_summary(result)
            for result in audited
            if result["conservativeReject"]
        ][:sample_limit],
    }


def stored_provider_candidate(row: Any) -> ProviderCandidate:
    metadata = parse_metadata_object(row["metadata_json"])
    raw = metadata.get("raw")
    return ProviderCandidate(
        provider_id=str(row["provider_id"]),
        external_id=str(row["external_id"]),
        title=str(row["title"]),
        url=str(row["url"]),
        duration_seconds=optional_float(metadata.get("duration_seconds")),
        channel=optional_string(metadata.get("channel")),
        channel_id=optional_string(metadata.get("channel_id")),
        thumbnail_url=optional_string(metadata.get("thumbnail_url")),
        view_count=optional_int(metadata.get("view_count")),
        raw=dict(raw) if isinstance(raw, dict) else {},
    )


def update_stored_candidate_audit(connection: Any, result: dict[str, Any]) -> None:
    row = connection.execute(
        """
        SELECT metadata_json
        FROM provider_candidates
        WHERE provider_id = ? AND external_id = ?
        """,
        (result["providerId"], result["externalId"]),
    ).fetchone()
    metadata = parse_metadata_object(row["metadata_json"] if row else "{}")
    metadata["stored_discovery_reaudit"] = {
        "previous_status": result["storedStatus"],
        "reason": result["reason"],
        "status": result["status"],
    }
    connection.execute(
        """
        UPDATE provider_candidates
        SET status = ?, metadata_json = ?, updated_at = CURRENT_TIMESTAMP
        WHERE provider_id = ? AND external_id = ?
        """,
        (
            result["status"],
            json.dumps(metadata, sort_keys=True),
            result["providerId"],
            result["externalId"],
        ),
    )


def stored_provider_counts(results: list[dict[str, Any]]) -> dict[str, dict[str, int]]:
    counts: dict[str, dict[str, int]] = {}

    for result in results:
        provider = str(result["providerId"])
        provider_counts = counts.setdefault(
            provider,
            {"samples": 0, "stalePositive": 0, "conservativeReject": 0},
        )
        provider_counts["samples"] += 1
        provider_counts["stalePositive"] += int(bool(result["stalePositive"]))
        provider_counts["conservativeReject"] += int(
            bool(result["conservativeReject"])
        )

    return counts


def stored_sample_summary(result: dict[str, Any]) -> dict[str, object]:
    return {
        "providerId": result["providerId"],
        "externalId": result["externalId"],
        "title": result["title"],
        "storedStatus": result["storedStatus"],
        "currentStatus": result["status"],
        "reason": result["reason"],
    }


def parse_metadata_object(value: object) -> dict[str, Any]:
    if not isinstance(value, str):
        return {}

    try:
        parsed = json.loads(value)
    except json.JSONDecodeError:
        return {}

    return dict(parsed) if isinstance(parsed, dict) else {}


def optional_string(value: object) -> str | None:
    return value if isinstance(value, str) and value else None


def optional_float(value: object) -> float | None:
    return float(value) if isinstance(value, (int, float)) else None


def optional_int(value: object) -> int | None:
    return int(value) if isinstance(value, (int, float)) else None


def search_live_provider(
    provider_id: str,
    options: LiveDiscoveryAuditOptions,
    provider: Any | None,
) -> tuple[dict[str, object], list[ProviderCandidate]]:
    if provider_id in {PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID} and provider is None:
        keys = stock_provider_env_keys(provider_id)
        configured_env = configured_env_key(keys)

        if configured_env is None:
            return (
                {
                    "id": provider_id,
                    "status": "missing-credentials",
                    "reason": f"{keys[0]} is not configured",
                    "configured": False,
                    "candidateCount": 0,
                },
                [],
            )

    active_provider = provider or live_provider(provider_id, options.page)
    provider_limit = 80 if provider_id in {PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID} else 10

    try:
        candidates = active_provider.search(
            options.query,
            max(1, min(options.limit, provider_limit)),
        )
    except Exception as error:  # noqa: BLE001 - live audit reports provider state.
        return (
            {
                "id": provider_id,
                "status": "blocked" if hard_gate_error(error) else "error",
                "reason": sanitize_error(error),
                "candidateCount": 0,
            },
            [],
        )

    limited = candidates[: options.limit]
    return (
        {
            "id": provider_id,
            "status": "ready" if limited else "no-candidates",
            "reason": "live-candidates-found" if limited else "live-search-empty",
            "candidateCount": len(candidates),
        },
        limited,
    )


def live_provider(provider_id: str, page: int = 1) -> Any:
    if provider_id == YOUTUBE_PROVIDER_ID:
        return YouTubeProvider()
    if provider_id == PEXELS_PROVIDER_ID:
        return PexelsProvider(
            StockProviderConfig(api_key_env="PEXELS_API_KEY", page=page)
        )
    if provider_id == PIXABAY_PROVIDER_ID:
        return PixabayProvider(
            StockProviderConfig(
                api_key_env="PIXABAY_API_KEY",
                api_key_env_aliases=("PEXABAY_API_KEY",),
                page=page,
            )
        )
    raise ValueError(f"Unsupported live discovery provider: {provider_id}")


def stock_provider_env_keys(provider_id: str) -> tuple[str, ...]:
    if provider_id == PEXELS_PROVIDER_ID:
        return ("PEXELS_API_KEY",)
    if provider_id == PIXABAY_PROVIDER_ID:
        return ("PIXABAY_API_KEY", "PEXABAY_API_KEY")
    return ()


def discovery_audit_cases() -> tuple[DiscoveryAuditCase, ...]:
    return (
        DiscoveryAuditCase(
            "moving_party_youtube",
            ProviderCandidate(
                provider_id=YOUTUBE_PROVIDER_ID,
                external_id="audit-party-youtube",
                title="Monochrome private party crowd dancing footage",
                url="https://www.youtube.com/watch?v=auditparty1",
            ),
            "selected",
        ),
        DiscoveryAuditCase(
            "moving_party_stock",
            ProviderCandidate(
                provider_id=PEXELS_PROVIDER_ID,
                external_id="audit-party-stock",
                title="Pexels people dancing under club lights",
                url="https://www.pexels.com/video/people-dancing-club-1/",
                raw={"provider_page": "people dancing under club lights"},
            ),
            "selected",
        ),
        DiscoveryAuditCase(
            "retro_party_stock",
            ProviderCandidate(
                provider_id=PIXABAY_PROVIDER_ID,
                external_id="audit-retro-stock",
                title="Pixabay disco dance floor archive footage crowd dancing",
                url="https://pixabay.com/videos/id-101/",
                raw={"tags": "disco, dance floor, archive, crowd dancing"},
            ),
            "selected",
        ),
        DiscoveryAuditCase(
            "static_still",
            ProviderCandidate(
                provider_id=YOUTUBE_PROVIDER_ID,
                external_id="audit-static",
                title="One static image with techno track",
                url="https://www.youtube.com/watch?v=auditstatic",
            ),
            "rejected",
        ),
        DiscoveryAuditCase(
            "visualizer",
            ProviderCandidate(
                provider_id=YOUTUBE_PROVIDER_ID,
                external_id="audit-visualizer",
                title="Dark techno visualizer audio spectrum loop",
                url="https://www.youtube.com/watch?v=auditvisual",
            ),
            "rejected",
        ),
        DiscoveryAuditCase(
            "tutorial",
            ProviderCandidate(
                provider_id=YOUTUBE_PROVIDER_ID,
                external_id="audit-tutorial",
                title="Hip Hop dance tutorial beginner choreography class",
                url="https://www.youtube.com/watch?v=audittut",
            ),
            "rejected",
        ),
        DiscoveryAuditCase(
            "music_video_without_picture_match",
            ProviderCandidate(
                provider_id=YOUTUBE_PROVIDER_ID,
                external_id="audit-music-video",
                title="Artist Name - Warehouse Heat Official Music Video",
                url="https://www.youtube.com/watch?v=auditmusic",
                channel="ArtistNameVEVO",
            ),
            "rejected",
        ),
        DiscoveryAuditCase(
            "song_title_without_picture_match",
            ProviderCandidate(
                provider_id=YOUTUBE_PROVIDER_ID,
                external_id="audit-song-title",
                title="DANCING QUEEN (ABBA)",
                url="https://www.youtube.com/watch?v=auditsong",
                channel="Music Uploads",
            ),
            "rejected",
        ),
        DiscoveryAuditCase(
            "light_only",
            ProviderCandidate(
                provider_id=PEXELS_PROVIDER_ID,
                external_id="audit-light-only",
                title="Pexels club laser lights moving head lighting demo",
                url="https://www.pexels.com/video/club-laser-grid-1/",
                raw={"provider_page": "club laser grid moving head lighting demo"},
            ),
            "rejected",
        ),
        DiscoveryAuditCase(
            "watermarked_preview",
            ProviderCandidate(
                provider_id=PIXABAY_PROVIDER_ID,
                external_id="audit-watermark",
                title="Pixabay crowd dancing stock preview watermark",
                url="https://pixabay.com/videos/id-102/",
                raw={"tags": "crowd, dancing, stock preview, watermark"},
            ),
            "rejected",
        ),
        DiscoveryAuditCase(
            "dance_competition",
            ProviderCandidate(
                provider_id=PEXELS_PROVIDER_ID,
                external_id="audit-competition",
                title="Pexels hip hop dance championship final stage performance",
                url="https://www.pexels.com/video/dance-championship-1/",
                raw={"provider_page": "hip hop dance championship finals"},
            ),
            "rejected",
        ),
        DiscoveryAuditCase(
            "off_theme_stock",
            ProviderCandidate(
                provider_id=PIXABAY_PROVIDER_ID,
                external_id="audit-off-theme",
                title="Pixabay nature mountains travel drone footage",
                url="https://pixabay.com/videos/id-103/",
                raw={"tags": "nature, mountains, tourism, travel, drone"},
            ),
            "rejected",
        ),
        DiscoveryAuditCase(
            "generic_off_topic_footage",
            ProviderCandidate(
                provider_id=YOUTUBE_PROVIDER_ID,
                external_id="audit-generic-footage",
                title="City skyline night traffic real footage",
                url="https://www.youtube.com/watch?v=auditcity1",
            ),
            "off-topic",
        ),
        DiscoveryAuditCase(
            "stock_junk_object_only",
            ProviderCandidate(
                provider_id=PIXABAY_PROVIDER_ID,
                external_id="audit-object-only",
                title="Pixabay turntable music record player speakers disco",
                url="https://pixabay.com/videos/id-104/",
                raw={"tags": "turntable, music, record player, speakers, disco"},
            ),
            "rejected",
        ),
    )


def evaluate_discovery_case(
    case: DiscoveryAuditCase,
    planned_style: str,
    negative_keywords: tuple[str, ...],
) -> dict[str, Any]:
    return {
        **evaluate_discovery_candidate(
            case.candidate,
            planned_style,
            negative_keywords,
            category=case.category,
        ),
        "expectedStatus": case.expected_status,
    }


def evaluate_discovery_candidate(
    candidate: ProviderCandidate,
    planned_style: str,
    negative_keywords: tuple[str, ...],
    *,
    category: str,
) -> dict[str, Any]:
    decision = candidate_party_quality_decision(candidate, planned_style)
    excluded = candidate_is_excluded_by_keywords(
        candidate,
        negative_keywords,
        planned_style,
    )
    matches_required = candidate_matches_required_content(
        candidate,
        planned_style,
    )
    status = "selected"
    reason = "accepted"

    if excluded:
        status = "rejected"
        reason = decision.reason or "strict discovery noise"
    elif not matches_required:
        status = "off-topic"
        reason = "missing required party content"

    return {
        "accepted": status == "selected",
        "category": category,
        "externalId": candidate.external_id,
        "matchesRequiredContent": matches_required,
        "partyQualityAccepted": decision.accepted,
        "providerId": candidate.provider_id,
        "reason": reason,
        "signals": list(decision.signals),
        "status": status,
        "title": candidate.title,
        "url": candidate.url,
    }


def assert_expected_results(results: list[dict[str, Any]]) -> None:
    mismatches = [
        {
            "category": result["category"],
            "expected": result["expectedStatus"],
            "status": result["status"],
        }
        for result in results
        if result["status"] != result["expectedStatus"]
    ]

    if mismatches:
        raise AssertionError(f"Discovery audit mismatches: {mismatches}")

    if not any(result["accepted"] for result in results):
        raise AssertionError("Discovery audit did not accept any good samples.")

    if not any(result["status"] == "off-topic" for result in results):
        raise AssertionError("Discovery audit did not exercise off-topic rejection.")


def persist_audit_results(
    data_dir: Path | None,
    results: list[dict[str, Any]],
) -> dict[str, int]:
    database_path = (data_dir or Path.cwd() / "data") / "library.sqlite3"

    with database_session(database_path) as connection:
        for result in results:
            connection.execute(
                """
                INSERT INTO provider_candidates (
                  id, provider_id, external_id, title, url, status,
                  score, metadata_json, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(provider_id, external_id) DO UPDATE SET
                  title = excluded.title,
                  url = excluded.url,
                  status = excluded.status,
                  score = excluded.score,
                  metadata_json = excluded.metadata_json,
                  updated_at = CURRENT_TIMESTAMP
                """,
                (
                    provider_candidate_id(
                        str(result["providerId"]),
                        str(result["externalId"]),
                    ),
                    result["providerId"],
                    result["externalId"],
                    result["title"],
                    str(result.get("url") or f"audit://{result['externalId']}"),
                    result["status"],
                    1.0 if result["accepted"] else 0.0,
                    json.dumps(result, sort_keys=True),
                ),
            )

        rows = connection.execute(
            """
            SELECT status, COUNT(*) AS count
            FROM provider_candidates
            GROUP BY status
            ORDER BY status
            """
        ).fetchall()

    return {str(row["status"]): int(row["count"]) for row in rows}


def build_totals(results: list[dict[str, Any]]) -> dict[str, int]:
    accepted = sum(1 for result in results if result["accepted"])
    rejected = len(results) - accepted
    off_topic = sum(1 for result in results if result["status"] == "off-topic")

    return {
        "accepted": accepted,
        "offTopic": off_topic,
        "rejected": rejected,
        "selected": accepted,
        "total": len(results),
    }


def sample_summary(result: dict[str, Any]) -> dict[str, object]:
    return {
        "category": result["category"],
        "providerId": result["providerId"],
        "reason": result["reason"],
        "status": result["status"],
        "title": result["title"],
    }
