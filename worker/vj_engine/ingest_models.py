from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .database import LOCAL_PROVIDER_ID


@dataclass(frozen=True)
class IngestOptions:
    data_dir: Path | None = None
    transcode: bool = True
    poster: bool = True
    scene_detection: bool = True
    analyze: bool = True
    min_width: int = 0
    min_height: int = 0
    min_motion: float = 0
    min_scene_cuts: int = 0
    provider_id: str = LOCAL_PROVIDER_ID
    source_url: str | None = None
    source_metadata: dict[str, Any] | None = None


@dataclass(frozen=True)
class IngestResult:
    asset_id: str
    provider_id: str
    source_path: str
    source_url: str | None
    status: str
    deduped: bool
    proxy_path: str | None
    poster_path: str | None
    thumbnail_path: str | None
    duration_seconds: float
    width: int
    height: int
    score: float
    fingerprint: str | None = None
    duplicate_of: str | None = None
    error_message: str | None = None
