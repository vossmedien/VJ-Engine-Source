from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable, Mapping
from dataclasses import asdict, dataclass
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from .database import (
    LOCAL_PROVIDER_ID,
    YOUTUBE_PROVIDER_ID,
    database_session,
)
from .party_asset_quality import asset_network_quality_reason
from .party_asset_flags import blocking_party_tags
from .party_quality_rules import (
    ASSET_BLOCKING_TAGS,
    CONTEXTUAL_THEME_PHRASES,
    HARD_REJECT_PHRASES,
    LOW_VALUE_CHANNEL_PHRASES,
    STOCK_HARD_REJECT_PHRASES,
    STOCK_OBJECT_ONLY_PHRASES,
    STOCK_OFF_THEME_PHRASES,
    STOCK_PARTY_REJECT_PHRASES,
    STOCK_PROVIDER_IDS,
    YOUTUBE_SPORTS_REJECT_PHRASES,
    YOUTUBE_STOCK_PHRASES,
    first_phrase,
    has_party_stock_context,
    has_people_visual_signal,
    has_stock_human_signal,
    has_stock_subject_signal,
    normalized,
    normalized_search_text,
    normalized_tag,
    phrase_matches,
    planned_style_allows_open_quality,
)
from .query_planner import DEFAULT_NEGATIVE_KEYWORDS
from .runtime import ensure_runtime_paths
from .youtube_title_quality import (
    has_music_context_without_footage,
    has_visual_signal,
    visual_signals,
    youtube_music_title_rejection_reason,
)


@dataclass(frozen=True)
class PartyQualityDecision:
    accepted: bool
    reason: str = ""
    signals: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


def candidate_fails_party_quality(
    candidate: Any,
    planned_style: str = "",
) -> bool:
    return not candidate_party_quality_decision(candidate, planned_style).accepted


def candidate_party_quality_decision(
    candidate: Any,
    planned_style: str = "",
) -> PartyQualityDecision:
    if candidate.provider_id in STOCK_PROVIDER_IDS:
        return stock_candidate_quality_decision(candidate, planned_style)

    if candidate.provider_id != YOUTUBE_PROVIDER_ID:
        return PartyQualityDecision(True, signals=("provider-exempt",))

    title = normalized(candidate.title)
    channel = normalized(candidate.channel or "")
    haystack = normalized_search_text(
        " ".join(
            str(value or "")
            for value in (
                candidate.title,
                candidate.channel,
                candidate.url,
                candidate.raw.get("tags"),
                candidate.raw.get("description"),
                candidate.raw.get("provider_page"),
                candidate.raw.get("webpage_url"),
            )
        )
    )

    phrase = first_phrase(
        haystack,
        HARD_REJECT_PHRASES
        + YOUTUBE_SPORTS_REJECT_PHRASES
        + YOUTUBE_STOCK_PHRASES,
    )
    if phrase:
        return PartyQualityDecision(False, f"blocked phrase: {phrase}")

    theme_phrase = contextual_theme_mismatch(haystack, planned_style)
    if theme_phrase:
        return PartyQualityDecision(False, f"off-theme event clip: {theme_phrase}")

    curation_phrase = first_phrase(haystack, DEFAULT_NEGATIVE_KEYWORDS)
    if curation_phrase:
        return PartyQualityDecision(False, f"blocked curation keyword: {curation_phrase}")

    channel_phrase = first_phrase(channel, LOW_VALUE_CHANNEL_PHRASES)
    if channel_phrase:
        return PartyQualityDecision(False, f"blocked channel: {channel_phrase}")

    music_rejection = youtube_music_title_rejection_reason(title, channel, haystack)
    if music_rejection:
        return PartyQualityDecision(False, music_rejection)

    return PartyQualityDecision(True, signals=visual_signals(title))


def stock_candidate_quality_decision(
    candidate: Any,
    planned_style: str = "",
) -> PartyQualityDecision:
    haystack = normalized_search_text(
        " ".join(
            str(value or "")
            for value in (
                candidate.title,
                candidate.url,
                candidate.raw.get("tags"),
                candidate.raw.get("description"),
                candidate.raw.get("provider_page"),
            )
        )
    )

    phrase = first_phrase(haystack, STOCK_HARD_REJECT_PHRASES)
    if phrase:
        return PartyQualityDecision(False, f"blocked stock phrase: {phrase}")

    theme_phrase = contextual_theme_mismatch(haystack, planned_style)
    if theme_phrase:
        return PartyQualityDecision(False, f"off-theme event clip: {theme_phrase}")

    if planned_style_allows_open_quality(planned_style):
        return PartyQualityDecision(True, signals=("stock-open-context",))

    phrase = first_phrase(haystack, STOCK_PARTY_REJECT_PHRASES)
    if phrase:
        return PartyQualityDecision(False, f"blocked party stock phrase: {phrase}")

    object_phrase = first_phrase(haystack, STOCK_OBJECT_ONLY_PHRASES)
    if object_phrase and not has_stock_human_signal(haystack):
        return PartyQualityDecision(
            False,
            f"object-only stock clip: {object_phrase}",
        )

    off_theme_phrase = first_phrase(haystack, STOCK_OFF_THEME_PHRASES)
    if off_theme_phrase and not has_party_stock_context(haystack):
        return PartyQualityDecision(
            False,
            f"off-theme stock clip: {off_theme_phrase}",
        )

    if not has_stock_subject_signal(haystack):
        return PartyQualityDecision(False, "stock clip without human subject signal")

    return PartyQualityDecision(True, signals=("stock-provider",))


def contextual_theme_mismatch(haystack: str, planned_style: str) -> str:
    normalized_style = normalized_search_text(planned_style)
    if not normalized_style:
        return ""

    for phrase in CONTEXTUAL_THEME_PHRASES:
        if phrase_matches(haystack, phrase) and not phrase_matches(
            normalized_style,
            phrase,
        ):
            return phrase
    return ""


def asset_party_quality_decision(
    row: Mapping[str, Any],
    tags: Iterable[str] = (),
    planned_style: str = "",
) -> PartyQualityDecision:
    metadata = safe_json_object(row.get("metadata_json"))
    metadata_tags = analysis_flags(metadata)
    tag_set = {
        normalized_tag(tag)
        for tag in (*tuple(tags), *metadata_tags)
        if normalized_tag(tag)
    }
    provider_id = str(row.get("provider_id") or "")
    title = str(row.get("title") or "")

    if provider_id == LOCAL_PROVIDER_ID:
        return PartyQualityDecision(True, signals=("local-provider",))

    if "user-accepted" in tag_set:
        return PartyQualityDecision(True, signals=("user-accepted",))
    blocking_tags = blocking_party_tags(row, tag_set, ASSET_BLOCKING_TAGS)

    if blocking_tags:
        return PartyQualityDecision(False, f"blocking tag: {blocking_tags[0]}")

    network_quality_reason = asset_network_quality_reason(
        row,
        provider_id,
        allow_low_motion=planned_style_allows_open_quality(planned_style),
    )
    if network_quality_reason:
        return PartyQualityDecision(False, network_quality_reason)

    if provider_id == YOUTUBE_PROVIDER_ID:
        candidate = provider_candidate_from_asset(row)
        decision = candidate_party_quality_decision(candidate, planned_style)
        if not decision.accepted:
            return decision

        motion = float(row.get("motion") or 0)
        quality = float(row.get("quality_score") or row.get("score") or 0)
        haystack = normalized(
            " ".join(
                str(value or "")
                for value in (
                    candidate.title,
                    candidate.channel,
                    candidate.raw.get("tags"),
                    candidate.raw.get("description"),
                )
            )
        )

        if motion < 0.04 and quality < 0.62:
            return PartyQualityDecision(False, "low motion YouTube asset")

        if (
            has_music_context_without_footage(haystack)
            and not has_visual_signal(haystack)
            and (motion < 0.12 or quality < 0.72)
        ):
            return PartyQualityDecision(
                False,
                "weak YouTube asset without footage signal",
            )

    if provider_id in STOCK_PROVIDER_IDS:
        candidate = provider_candidate_from_asset(row)
        decision = stock_candidate_quality_decision(candidate, planned_style)
        if not decision.accepted:
            return decision

        motion = float(row.get("motion") or 0)
        quality = float(row.get("quality_score") or row.get("score") or 0)
        haystack = normalized(
            " ".join(
                str(value or "")
                for value in (
                    candidate.title,
                    candidate.raw.get("tags"),
                    candidate.raw.get("description"),
                    candidate.raw.get("provider_page"),
                )
            )
        )

        if (
            "needs-review" in tag_set
            and not has_people_visual_signal(haystack)
            and (motion < 0.08 or quality < 0.58)
        ):
            return PartyQualityDecision(
                False,
                "weak stock asset without people signal",
            )

    if not title.strip():
        return PartyQualityDecision(False, "missing title")

    return PartyQualityDecision(True, signals=tuple(sorted(tag_set)))


def reject_asset_if_party_quality_failed(
    connection: sqlite3.Connection,
    asset_id: str | None,
    planned_style: str = "",
) -> PartyQualityDecision | None:
    if not asset_id:
        return None

    row, tags = load_asset_quality_row(connection, asset_id)
    if not row:
        return None

    decision = asset_party_quality_decision(row, tags, planned_style)
    if decision.accepted:
        return None

    reject_asset_for_party_quality(connection, asset_id, decision)
    return decision


def audit_party_quality(
    data_dir: Path | None = None,
    *,
    apply: bool = False,
    planned_style: str = "",
) -> dict[str, object]:
    runtime_paths = ensure_runtime_paths(data_dir)
    rejected: list[dict[str, object]] = []
    scanned = 0

    with database_session(runtime_paths.database) as connection:
        rows = connection.execute(
            """
            SELECT id
            FROM assets
            WHERE status = 'ready'
            ORDER BY updated_at DESC
            """
        ).fetchall()

        for asset in rows:
            scanned += 1
            asset_id = str(asset["id"])
            row, tags = load_asset_quality_row(connection, asset_id)
            if not row:
                continue

            decision = asset_party_quality_decision(row, tags, planned_style)
            if decision.accepted:
                continue

            rejected.append(
                {
                    "asset_id": asset_id,
                    "title": str(row["title"] or ""),
                    "provider_id": str(row["provider_id"] or ""),
                    "reason": decision.reason,
                }
            )
            if apply:
                reject_asset_for_party_quality(connection, asset_id, decision)

    return {
        "ok": True,
        "applied": apply,
        "scanned": scanned,
        "rejected": len(rejected),
        "rejected_assets": rejected,
    }


def load_asset_quality_row(
    connection: sqlite3.Connection,
    asset_id: str,
) -> tuple[dict[str, Any] | None, tuple[str, ...]]:
    row = connection.execute(
        """
        SELECT id, provider_id, title, status, source_path, metadata_json,
               duration_seconds, width, height, score, quality_score, motion
        FROM assets
        WHERE id = ?
        LIMIT 1
        """,
        (asset_id,),
    ).fetchone()
    tags = connection.execute(
        """
        SELECT tags.label
        FROM tags
        JOIN asset_tags ON asset_tags.tag_id = tags.id
        WHERE asset_tags.asset_id = ?
        """,
        (asset_id,),
    ).fetchall()
    return (dict(row) if row else None), tuple(str(tag["label"]) for tag in tags)


def reject_asset_for_party_quality(
    connection: sqlite3.Connection,
    asset_id: str,
    decision: PartyQualityDecision,
) -> None:
    row = connection.execute(
        """
        SELECT provider_id, metadata_json, proxy_path
        FROM assets
        WHERE id = ?
        LIMIT 1
        """,
        (asset_id,),
    ).fetchone()
    if not row:
        return

    proxy_removed = remove_unshared_rejected_proxy(
        connection,
        asset_id,
        str(row["proxy_path"] or ""),
    )
    metadata = safe_json_object(row["metadata_json"])
    metadata["party_quality"] = {
        **decision.to_dict(),
        "audit": "ready-asset-quality",
        "proxy_removed": proxy_removed,
    }
    connection.execute(
        """
        UPDATE assets
        SET status = 'rejected',
            error_message = ?,
            metadata_json = ?,
            proxy_path = CASE WHEN ? THEN NULL ELSE proxy_path END,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (
            f"Rejected by party quality audit: {decision.reason}",
            json.dumps(metadata, sort_keys=True),
            int(proxy_removed),
            asset_id,
        ),
    )
    mark_provider_candidate_quality_filtered(
        connection,
        str(row["provider_id"] or ""),
        metadata,
    )


def remove_unshared_rejected_proxy(
    connection: sqlite3.Connection,
    asset_id: str,
    proxy_path: str,
) -> bool:
    if not proxy_path:
        return False

    shared_count = connection.execute(
        "SELECT COUNT(*) FROM assets WHERE id != ? AND proxy_path = ?",
        (asset_id, proxy_path),
    ).fetchone()[0]
    if shared_count:
        return False

    try:
        Path(proxy_path).unlink(missing_ok=True)
    except OSError:
        return False

    return True


def mark_provider_candidate_quality_filtered(
    connection: sqlite3.Connection,
    provider_id: str,
    metadata: Mapping[str, Any],
) -> None:
    provider = metadata.get("provider")
    provider_metadata = provider.get("metadata") if isinstance(provider, dict) else {}
    if not isinstance(provider_metadata, dict):
        return

    external_id = str(
        provider_metadata.get("external_id") or provider_metadata.get("id") or ""
    ).strip()
    if not provider_id or not external_id:
        return

    connection.execute(
        """
        UPDATE provider_candidates
        SET status = 'quality-filtered',
            updated_at = CURRENT_TIMESTAMP
        WHERE provider_id = ?
          AND external_id = ?
        """,
        (provider_id, external_id),
    )


def provider_candidate_from_asset(row: Mapping[str, Any]) -> SimpleNamespace:
    metadata = safe_json_object(row.get("metadata_json"))
    provider = metadata.get("provider")
    provider_metadata = provider.get("metadata") if isinstance(provider, dict) else {}
    raw = dict(provider_metadata) if isinstance(provider_metadata, dict) else {}
    external_id = str(raw.get("external_id") or raw.get("id") or row.get("id"))
    url = str(raw.get("webpage_url") or raw.get("url") or row.get("source_path") or "")
    return SimpleNamespace(
        provider_id=str(row.get("provider_id") or ""),
        external_id=external_id,
        title=str(row.get("title") or raw.get("title") or external_id),
        url=url,
        duration_seconds=to_float(row.get("duration_seconds") or raw.get("duration")),
        channel=optional_string(raw.get("channel") or raw.get("uploader")),
        channel_id=optional_string(raw.get("channel_id") or raw.get("uploader_id")),
        thumbnail_url=optional_string(raw.get("thumbnail")),
        view_count=to_int(raw.get("view_count")),
        raw=raw,
    )


def safe_json_object(value: object) -> dict[str, Any]:
    if isinstance(value, dict):
        return dict(value)
    if not isinstance(value, str) or not value.strip():
        return {}
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError:
        return {}
    return dict(parsed) if isinstance(parsed, dict) else {}


def analysis_flags(metadata: Mapping[str, Any]) -> tuple[str, ...]:
    analysis = metadata.get("analysis")
    if not isinstance(analysis, Mapping):
        return ()

    flags = analysis.get("flags")
    if not isinstance(flags, list):
        return ()

    return tuple(str(flag) for flag in flags if str(flag).strip())


def optional_string(value: object) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def to_float(value: object) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def to_int(value: object) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None
