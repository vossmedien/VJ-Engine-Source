from __future__ import annotations

import json
import sqlite3
from typing import Protocol

from .curator_asset_metadata import merge_asset_source_metadata
from .curator_asset_quality import AssetFilterConfig, count_assets, count_ready_assets
from .providers import ProviderCandidate
from .providers.base import provider_candidate_id
from .track_links import visual_asset_link_allowed


class CuratorSummaryProtocol(Protocol):
    run_id: str
    style: str
    status: str
    ready_assets: int
    duplicate_assets: int
    ready_asset_ids: list[str]
    candidate_status_counts: dict[str, int]

    def to_dict(self) -> dict[str, object]: ...


def create_curator_run(
    connection: sqlite3.Connection,
    summary: CuratorSummaryProtocol,
) -> None:
    connection.execute(
        """
        INSERT INTO curator_runs (id, style, status, summary_json)
        VALUES (?, ?, ?, ?)
        """,
        (
            summary.run_id,
            summary.style,
            summary.status,
            json.dumps(summary.to_dict(), sort_keys=True),
        ),
    )


def finish_curator_run(
    connection: sqlite3.Connection,
    summary: CuratorSummaryProtocol,
) -> None:
    connection.execute(
        """
        UPDATE curator_runs SET status = ?, summary_json = ?,
          completed_at = CURRENT_TIMESTAMP WHERE id = ?
        """,
        (
            summary.status,
            json.dumps(summary.to_dict(), sort_keys=True),
            summary.run_id,
        ),
    )


def record_candidate(
    connection: sqlite3.Connection,
    candidate: ProviderCandidate,
    status: str,
) -> None:
    score = float(candidate.raw.get("score", 0) or 0)
    connection.execute(
        """
        INSERT INTO provider_candidates (
          id, provider_id, external_id, title, url, status,
          score, metadata_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(provider_id, external_id) DO UPDATE SET
          title = excluded.title, url = excluded.url, status = excluded.status,
          score = excluded.score, metadata_json = excluded.metadata_json,
          updated_at = CURRENT_TIMESTAMP
        """,
        (
            provider_candidate_id(candidate.provider_id, candidate.external_id),
            candidate.provider_id,
            candidate.external_id,
            candidate.title,
            candidate.url,
            status,
            score,
            json.dumps(candidate.to_dict(), sort_keys=True),
        ),
    )


def candidate_already_downloaded(
    connection: sqlite3.Connection,
    candidate: ProviderCandidate,
) -> bool:
    status = candidate_previous_attempt_status(connection, candidate)
    return status in {"already-downloaded", "previous-error"}


def reuse_existing_candidate(
    connection: sqlite3.Connection,
    candidate: ProviderCandidate,
    source_metadata: dict[str, object] | None,
) -> str | None:
    if candidate_curated_status(connection, candidate) == "user-rejected":
        return None

    row = connection.execute(
        """
        SELECT downloads.asset_id, assets.duplicate_of,
          assets.status AS asset_status, target_assets.status AS target_status
        FROM downloads
        LEFT JOIN assets ON assets.id = downloads.asset_id
        LEFT JOIN assets target_assets ON target_assets.id = assets.duplicate_of
        WHERE downloads.provider_id = ? AND downloads.source_url = ?
          AND downloads.status IN ('downloaded', 'ingested')
          AND downloads.asset_id IS NOT NULL LIMIT 1
        """,
        (candidate.provider_id, candidate.url),
    ).fetchone()
    if not row:
        return None

    asset_id = str(row["duplicate_of"] or row["asset_id"] or "").strip()
    status = str(row["target_status"] or row["asset_status"] or "")
    if not asset_id or status != "ready":
        return None
    if not visual_asset_link_allowed(connection, asset_id, source_metadata):
        return None
    return asset_id if merge_asset_source_metadata(
        connection,
        asset_id,
        source_metadata,
    ) else None


def candidate_previous_attempt_status(
    connection: sqlite3.Connection,
    candidate: ProviderCandidate,
) -> str | None:
    curated_status = candidate_curated_status(connection, candidate)
    if curated_status == "user-rejected":
        return "previous-error"

    download = connection.execute(
        """
        SELECT downloads.status, assets.status AS asset_status,
          target_assets.status AS target_status
        FROM downloads
        LEFT JOIN assets ON assets.id = downloads.asset_id
        LEFT JOIN assets target_assets ON target_assets.id = assets.duplicate_of
        WHERE downloads.provider_id = ? AND downloads.source_url = ?
          AND downloads.status IN ('downloaded', 'ingested', 'error') LIMIT 1
        """,
        (candidate.provider_id, candidate.url),
    ).fetchone()
    if download:
        asset_status = str(download["target_status"] or download["asset_status"] or "")
        if download["status"] == "error" or asset_status != "ready":
            return "previous-error"
        return "already-downloaded"

    if not curated_status:
        return None
    if curated_status in {"already-downloaded", "ready", "duplicate"}:
        return "already-downloaded"
    if curated_status in {"duration-filtered", "off-topic", "rejected"}:
        return None
    return "previous-error"


def candidate_curated_status(
    connection: sqlite3.Connection,
    candidate: ProviderCandidate,
) -> str | None:
    curated = connection.execute(
        """
        SELECT status FROM provider_candidates
        WHERE provider_id = ? AND external_id = ?
          AND status IN (
            'already-downloaded', 'ready', 'duplicate', 'quality-filtered',
            'duration-filtered', 'rejected', 'error', 'off-topic',
            'previous-error', 'user-rejected'
          ) LIMIT 1
        """,
        (candidate.provider_id, candidate.external_id),
    ).fetchone()
    return str(curated["status"]) if curated else None


def count_candidate_status(summary: CuratorSummaryProtocol, status: str) -> None:
    summary.candidate_status_counts[status] = (
        summary.candidate_status_counts.get(status, 0) + 1
    )


def append_ready_asset_id(summary: CuratorSummaryProtocol, asset_id: str) -> None:
    if asset_id and asset_id not in summary.ready_asset_ids:
        summary.ready_asset_ids.append(asset_id)


def refresh_asset_counts(
    connection: sqlite3.Connection,
    summary: CuratorSummaryProtocol,
    config: AssetFilterConfig,
) -> None:
    summary.ready_assets = count_ready_assets(connection, config)
    summary.duplicate_assets = count_assets(connection, "duplicate")
