from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from ..database import database_session


class ProviderError(RuntimeError):
    pass


@dataclass(frozen=True)
class ProviderCandidate:
    provider_id: str
    external_id: str
    title: str
    url: str
    duration_seconds: float | None = None
    channel: str | None = None
    channel_id: str | None = None
    thumbnail_url: str | None = None
    view_count: int | None = None
    raw: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ProviderDownload:
    provider_id: str
    download_id: str
    source_url: str
    quarantine_path: Path
    media_path: Path
    info_json_path: Path | None
    metadata: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        payload = asdict(self)
        payload["quarantine_path"] = str(self.quarantine_path)
        payload["media_path"] = str(self.media_path)
        payload["info_json_path"] = str(self.info_json_path) if self.info_json_path else None
        return payload


@dataclass(frozen=True)
class ProviderBlocklist:
    video_ids: frozenset[str] = frozenset()
    channel_ids: frozenset[str] = frozenset()
    channels: frozenset[str] = frozenset()
    keywords: frozenset[str] = frozenset()

    def is_blocked(self, candidate: ProviderCandidate) -> bool:
        lower_title = candidate.title.lower()
        lower_channel = (candidate.channel or "").lower()

        return (
            candidate.external_id in self.video_ids
            or bool(candidate.channel_id and candidate.channel_id in self.channel_ids)
            or bool(lower_channel and lower_channel in self.channels)
            or any(keyword.lower() in lower_title for keyword in self.keywords)
        )


def provider_download_id(provider_id: str, external_id: str, source_url: str) -> str:
    digest = hashlib.sha256(f"{provider_id}:{external_id}:{source_url}".encode("utf-8"))
    return f"dl_{digest.hexdigest()[:24]}"


def provider_candidate_id(provider_id: str, external_id: str) -> str:
    digest = hashlib.sha256(f"{provider_id}:{external_id}".encode("utf-8"))
    return f"cand_{digest.hexdigest()[:24]}"


def record_provider_download(
    database_path: Path,
    download: ProviderDownload,
    status: str,
    asset_id: str | None,
    error_message: str | None = None,
) -> None:
    with database_session(database_path) as connection:
        connection.execute(
            """
            INSERT INTO downloads (
              id, asset_id, provider_id, source_url, status, error_message,
              metadata_json, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(provider_id, source_url) DO UPDATE SET
              asset_id = excluded.asset_id,
              status = excluded.status,
              error_message = excluded.error_message,
              metadata_json = excluded.metadata_json,
              updated_at = CURRENT_TIMESTAMP
            """,
            (
                download.download_id,
                asset_id,
                download.provider_id,
                download.source_url,
                status,
                error_message,
                json.dumps(download.to_dict(), sort_keys=True),
            ),
        )
