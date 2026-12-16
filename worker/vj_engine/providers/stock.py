from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen

from ..database import PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID
from ..ingest import IngestOptions, IngestResult, ingest_files
from ..runtime import ensure_runtime_paths
from .base import (
    ProviderCandidate,
    ProviderDownload,
    ProviderError,
    provider_download_id,
    record_provider_download,
)


PEXELS_VIDEO_SEARCH_URL = "https://api.pexels.com/v1/videos/search"
PIXABAY_VIDEO_SEARCH_URL = "https://pixabay.com/api/videos/"
MIN_STOCK_WIDTH = 1920
MIN_STOCK_HEIGHT = 1080
MAX_STOCK_DOWNLOAD_BYTES = 512 * 1024 * 1024
STOCK_DOWNLOAD_CHUNK_BYTES = 1024 * 1024
MAX_STOCK_SEARCH_PAGE = 100
PIXABAY_MAX_ACCESSIBLE_RESULTS = 500
DEFAULT_STOCK_HEADERS = {
    "Accept": "application/json, video/*;q=0.9, */*;q=0.8",
    "User-Agent": "VJ Engine/0.1 (+local-party-visuals)",
}


class StockHttpClient(Protocol):
    def get_json(
        self,
        url: str,
        *,
        params: dict[str, Any],
        headers: dict[str, str],
        timeout_seconds: int,
    ) -> dict[str, Any]: ...

    def download(
        self,
        url: str,
        destination: Path,
        *,
        headers: dict[str, str],
        timeout_seconds: int,
    ) -> None: ...


class UrllibStockHttpClient:
    def get_json(
        self,
        url: str,
        *,
        params: dict[str, Any],
        headers: dict[str, str],
        timeout_seconds: int,
    ) -> dict[str, Any]:
        request_url = f"{url}?{urlencode(params)}" if params else url
        request = Request(request_url, headers=stock_headers(headers))

        with urlopen(request, timeout=timeout_seconds) as response:
            payload = json.loads(response.read().decode("utf-8"))

        if not isinstance(payload, dict):
            raise ProviderError(f"Stock provider did not return a JSON object: {url}")

        return payload

    def download(
        self,
        url: str,
        destination: Path,
        *,
        headers: dict[str, str],
        timeout_seconds: int,
    ) -> None:
        destination.parent.mkdir(parents=True, exist_ok=True)
        request = Request(url, headers=stock_headers(headers))

        try:
            with urlopen(request, timeout=timeout_seconds) as response:
                started_at = time.monotonic()
                total_bytes = 0

                with destination.open("wb") as handle:
                    while True:
                        if time.monotonic() - started_at > timeout_seconds:
                            raise ProviderError(
                                "Stock download exceeded total timeout "
                                f"of {timeout_seconds}s."
                            )

                        chunk = response.read(STOCK_DOWNLOAD_CHUNK_BYTES)
                        if not chunk:
                            break

                        total_bytes += len(chunk)
                        if total_bytes > MAX_STOCK_DOWNLOAD_BYTES:
                            raise ProviderError(
                                "Stock download exceeded size cap "
                                f"of {MAX_STOCK_DOWNLOAD_BYTES} bytes."
                            )

                        handle.write(chunk)
        except Exception:
            destination.unlink(missing_ok=True)
            raise


@dataclass(frozen=True)
class StockProviderConfig:
    enabled: bool = True
    api_key: str | None = None
    api_key_env: str = ""
    api_key_env_aliases: tuple[str, ...] = ()
    page: int = 1
    per_page: int = 8
    min_delay_seconds: float = 1.0
    timeout_seconds: int = 45


class PexelsProvider:
    provider_id = PEXELS_PROVIDER_ID
    priority = 80

    def __init__(
        self,
        config: StockProviderConfig | None = None,
        http_client: StockHttpClient | None = None,
    ) -> None:
        self.config = config or StockProviderConfig(api_key_env="PEXELS_API_KEY")
        self.http_client = http_client or UrllibStockHttpClient()
        self.enabled = self.config.enabled
        self._last_call_at = 0.0

    def search(self, query: str, limit: int = 8) -> list[ProviderCandidate]:
        if not self.enabled:
            return []

        api_key = resolve_api_key(self.config)
        self._throttle()
        payload = self.http_client.get_json(
            PEXELS_VIDEO_SEARCH_URL,
            params={
                "query": query,
                "orientation": "landscape",
                "page": stock_page(self.config.page),
                "size": "large",
                "per_page": max(1, min(limit or self.config.per_page, 80)),
            },
            headers={"Authorization": api_key},
            timeout_seconds=self.config.timeout_seconds,
        )
        videos = payload.get("videos", [])
        return [
            parse_pexels_video(video)
            for video in videos
            if isinstance(video, dict) and choose_pexels_file(video.get("video_files", []))
        ]

    def download_candidate(
        self,
        candidate: ProviderCandidate,
        data_dir: Path | None = None,
    ) -> IngestResult:
        return download_stock_candidate(self, candidate, data_dir)

    def _throttle(self) -> None:
        throttle(self.config.min_delay_seconds, self._last_call_at)
        self._last_call_at = time.monotonic()


class PixabayProvider:
    provider_id = PIXABAY_PROVIDER_ID
    priority = 70

    def __init__(
        self,
        config: StockProviderConfig | None = None,
        http_client: StockHttpClient | None = None,
    ) -> None:
        self.config = config or StockProviderConfig(
            api_key_env="PIXABAY_API_KEY",
            api_key_env_aliases=("PEXABAY_API_KEY",),
        )
        self.http_client = http_client or UrllibStockHttpClient()
        self.enabled = self.config.enabled
        self._last_call_at = 0.0

    def search(self, query: str, limit: int = 8) -> list[ProviderCandidate]:
        if not self.enabled:
            return []

        api_key = resolve_api_key(self.config)
        per_page = max(3, min(limit or self.config.per_page, 200))
        page = stock_page(self.config.page)
        if (page - 1) * per_page >= PIXABAY_MAX_ACCESSIBLE_RESULTS:
            return []

        self._throttle()
        payload = self.http_client.get_json(
            PIXABAY_VIDEO_SEARCH_URL,
            params={
                "key": api_key,
                "q": pixabay_search_query(query),
                "video_type": "all",
                "safesearch": "true",
                "min_width": MIN_STOCK_WIDTH,
                "min_height": MIN_STOCK_HEIGHT,
                "order": "popular",
                "page": page,
                "per_page": per_page,
            },
            headers={},
            timeout_seconds=self.config.timeout_seconds,
        )
        hits = payload.get("hits", [])
        return [
            parse_pixabay_video(hit)
            for hit in hits
            if isinstance(hit, dict) and choose_pixabay_video(hit.get("videos", {}))
        ][:limit]

    def download_candidate(
        self,
        candidate: ProviderCandidate,
        data_dir: Path | None = None,
    ) -> IngestResult:
        return download_stock_candidate(self, candidate, data_dir)

    def _throttle(self) -> None:
        throttle(self.config.min_delay_seconds, self._last_call_at)
        self._last_call_at = time.monotonic()


def resolve_api_key(config: StockProviderConfig) -> str:
    api_key = config.api_key or first_configured_env(
        (config.api_key_env, *config.api_key_env_aliases)
    )

    if not api_key:
        raise ProviderError(f"{config.api_key_env} is not configured.")

    return api_key


def first_configured_env(keys: tuple[str, ...]) -> str:
    for key in keys:
        value = os.environ.get(key, "")

        if value:
            return value

    return ""


def stock_headers(headers: dict[str, str]) -> dict[str, str]:
    return {**DEFAULT_STOCK_HEADERS, **headers}


def stock_page(page: int) -> int:
    return max(1, min(int(page or 1), MAX_STOCK_SEARCH_PAGE))


def pixabay_search_query(query: str) -> str:
    normalized_query = query.lower()
    if "people dancing" in normalized_query and (
        "nightclub" in normalized_query
        or "party" in normalized_query
        or "footage" in normalized_query
    ):
        return "dance celebrate people dancing footage"

    return query


def humanized_pexels_slug(url: object, external_id: str) -> str:
    if not url:
        return ""

    slug = ""
    for part in reversed(urlparse(str(url)).path.strip("/").split("/")):
        if part and part != "video":
            slug = part
            break

    if not slug:
        return ""

    suffix = f"-{external_id}"
    if external_id and slug.endswith(suffix):
        slug = slug[: -len(suffix)]

    words = [word for word in slug.split("-") if word and not word.isdigit()]
    return " ".join(words)


def parse_pexels_video(raw: dict[str, Any]) -> ProviderCandidate:
    video_file = choose_pexels_file(raw.get("video_files", []))

    if not video_file:
        raise ProviderError("Pexels video does not contain a usable mp4 file.")

    pictures = raw.get("video_pictures") or []
    thumbnail_url = None

    if pictures and isinstance(pictures[0], dict):
        thumbnail_url = optional_string(pictures[0].get("picture"))

    external_id = str(raw.get("id") or video_file.get("id"))
    photographer = optional_string(
        raw.get("user", {}).get("name")
        if isinstance(raw.get("user"), dict)
        else None
    )
    description = humanized_pexels_slug(raw.get("url"), external_id)
    title = "Pexels " + (description or external_id)
    if photographer:
        title = f"{title} by {photographer}"

    return ProviderCandidate(
        provider_id=PEXELS_PROVIDER_ID,
        external_id=external_id,
        title=title,
        url=str(raw.get("url") or video_file["link"]),
        duration_seconds=to_float(raw.get("duration")),
        channel=photographer,
        thumbnail_url=thumbnail_url,
        raw={
            "download_url": video_file["link"],
            "duration": raw.get("duration"),
            "width": raw.get("width"),
            "height": raw.get("height"),
            "photographer": photographer,
            "description": description,
            "provider_page": raw.get("url"),
            "file": compact_pexels_file(video_file),
        },
    )


def parse_pixabay_video(raw: dict[str, Any]) -> ProviderCandidate:
    rendition = choose_pixabay_video(raw.get("videos", {}))

    if not rendition:
        raise ProviderError("Pixabay video does not contain a usable video rendition.")

    external_id = str(raw.get("id") or "")
    user = optional_string(raw.get("user"))
    tags = optional_string(raw.get("tags")) or external_id

    return ProviderCandidate(
        provider_id=PIXABAY_PROVIDER_ID,
        external_id=external_id,
        title=f"Pixabay {tags}",
        url=str(raw.get("pageURL") or rendition["url"]),
        duration_seconds=to_float(raw.get("duration")),
        channel=user,
        thumbnail_url=optional_string(rendition.get("thumbnail")),
        view_count=to_int(raw.get("views")),
        raw={
            "download_url": rendition["url"],
            "duration": raw.get("duration"),
            "tags": tags,
            "user": user,
            "provider_page": raw.get("pageURL"),
            "file": compact_pixabay_rendition(rendition),
        },
    )


def choose_pexels_file(video_files: Any) -> dict[str, Any] | None:
    if not isinstance(video_files, list):
        return None

    files = [
        item
        for item in video_files
        if isinstance(item, dict)
        and item.get("link")
        and item.get("file_type") == "video/mp4"
        and is_full_hd_landscape(item)
    ]

    if not files:
        return None

    def sort_key(item: dict[str, Any]) -> tuple[int, int, float, int, int]:
        width = to_int(item.get("width")) or 0
        height = to_int(item.get("height")) or 0
        fps = to_float(item.get("fps")) or 0
        smooth_rank = 0 if 50 <= fps <= 60.5 else 1
        direct_play_rank = 0 if width <= 1920 and height <= 1080 else 1
        fps_distance = abs(60 - fps) if fps else 1000
        return (smooth_rank, direct_play_rank, fps_distance, width * height, width)

    return sorted(files, key=sort_key)[0]


def choose_pixabay_video(videos: Any) -> dict[str, Any] | None:
    if not isinstance(videos, dict):
        return None

    renditions = [
        rendition
        for rendition in videos.values()
        if isinstance(rendition, dict)
        and rendition.get("url")
        and is_full_hd_landscape(rendition)
    ]

    if renditions:
        return sorted(
            renditions,
            key=lambda item: (
                (to_int(item.get("width")) or 0) * (to_int(item.get("height")) or 0),
                to_int(item.get("width")) or 0,
            ),
        )[0]

    return None


def is_full_hd_landscape(item: dict[str, Any]) -> bool:
    width = to_int(item.get("width")) or 0
    height = to_int(item.get("height")) or 0
    return width >= MIN_STOCK_WIDTH and height >= MIN_STOCK_HEIGHT and width >= height


def download_stock_candidate(
    provider,
    candidate: ProviderCandidate,
    data_dir: Path | None = None,
) -> IngestResult:
    download_url = candidate.raw.get("download_url")

    if not isinstance(download_url, str) or not download_url.startswith("http"):
        raise ProviderError(f"Candidate has no downloadable URL: {candidate.external_id}")

    runtime_paths = ensure_runtime_paths(data_dir)
    download_id = provider_download_id(provider.provider_id, candidate.external_id, download_url)
    quarantine_dir = Path(runtime_paths.cache) / "downloads" / provider.provider_id / download_id
    media_path = quarantine_dir / "source.mp4"
    info_json_path = quarantine_dir / "source.info.json"
    provider.http_client.download(
        download_url,
        media_path,
        headers={},
        timeout_seconds=provider.config.timeout_seconds,
    )
    info_json_path.write_text(json.dumps(candidate.to_dict(), sort_keys=True), encoding="utf-8")
    download = ProviderDownload(
        provider_id=provider.provider_id,
        download_id=download_id,
        source_url=candidate.url,
        quarantine_path=quarantine_dir,
        media_path=media_path,
        info_json_path=info_json_path,
        metadata=candidate.raw,
    )
    record_provider_download(Path(runtime_paths.database), download, "downloaded", None)
    result = ingest_files(
        [media_path],
        IngestOptions(
            data_dir=data_dir,
            provider_id=provider.provider_id,
            source_url=candidate.url,
            source_metadata={
                **candidate.raw,
                "external_id": candidate.external_id,
                "provider_page": candidate.url,
                "title": candidate.title,
            },
        ),
    )[0]
    record_provider_download(
        Path(runtime_paths.database),
        download,
        "ingested" if result.status in {"ready", "duplicate"} else "error",
        result.asset_id,
        result.error_message,
    )
    return result


def throttle(min_delay_seconds: float, last_call_at: float) -> None:
    elapsed = time.monotonic() - last_call_at
    delay = max(0, min_delay_seconds - elapsed)

    if delay:
        time.sleep(delay)


def compact_pexels_file(video_file: dict[str, Any]) -> dict[str, Any]:
    allowed = ("id", "quality", "file_type", "width", "height", "fps", "link")
    return {key: video_file[key] for key in allowed if key in video_file}


def compact_pixabay_rendition(rendition: dict[str, Any]) -> dict[str, Any]:
    allowed = ("url", "width", "height", "size", "thumbnail")
    return {key: rendition[key] for key in allowed if key in rendition}


def optional_string(value: object) -> str | None:
    return str(value) if value is not None and str(value) else None


def to_float(value: object) -> float | None:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def to_int(value: object) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None
