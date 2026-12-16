from __future__ import annotations

import hashlib
import json
import os
import signal
import shlex
import shutil
import sqlite3
import subprocess
import time
from dataclasses import asdict, dataclass
from dataclasses import replace
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import parse_qs, urlparse

from ..database import YOUTUBE_PROVIDER_ID, database_session
from ..ingest import IngestOptions, IngestResult, ingest_files
from ..party_quality import candidate_fails_party_quality
from ..query_planner import build_query_plan, candidate_has_negative_keyword
from ..runtime import ensure_runtime_paths
from .base import ProviderBlocklist, ProviderCandidate, ProviderDownload, ProviderError


DEFAULT_YTDLP = "/opt/homebrew/bin/yt-dlp"
YOUTUBE_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
}
YOUTUBE_DOWNLOAD_FORMAT = (
    "bv*[height=1080][vcodec^=avc1][ext=mp4]+ba[ext=m4a]/"
    "b[height=1080][vcodec^=avc1][ext=mp4]/"
    "bestvideo[height=1080]+bestaudio/"
    "best[height=1080]/"
    "bv*[height<=1080]+ba/"
    "b[height<=1080]/"
    "bv*+ba/"
    "best"
)
YOUTUBE_SECRET_ENV_KEYS = (
    "VJ_ENGINE_YOUTUBE_COOKIES_FILE",
    "VJ_ENGINE_YOUTUBE_COOKIES_FROM_BROWSER",
    "VJ_ENGINE_YOUTUBE_EXTRACTOR_ARGS",
    "VJ_ENGINE_YOUTUBE_VISITOR_DATA",
)


@dataclass(frozen=True)
class YouTubeProviderConfig:
    enabled: bool = True
    max_results: int = 8
    min_width: int = 1920
    min_height: int = 1080
    min_motion: float = 0.055
    min_scene_cuts: int = 2
    js_runtime: str | None = None
    min_delay_seconds: float = 1.0
    retries: int = 2
    timeout_seconds: int = 90
    search_timeout_seconds: int = 45
    download_timeout_seconds: int = 600
    cookies_file: str | None = None
    cookies_from_browser: str | None = None
    extractor_args: tuple[str, ...] = ()
    impersonate: str | None = None
    sleep_requests_seconds: float | None = None


class YouTubeClient(Protocol):
    def version(self) -> str: ...

    def search(self, query: str, limit: int) -> list[ProviderCandidate]: ...

    def probe_url(self, url: str) -> ProviderCandidate: ...

    def download(self, url: str, quarantine_dir: Path) -> ProviderDownload: ...


def youtube_config_from_environment(
    config: YouTubeProviderConfig,
) -> YouTubeProviderConfig:
    extractor_args = list(config.extractor_args)
    raw_extractor_args = clean_env("VJ_ENGINE_YOUTUBE_EXTRACTOR_ARGS")
    visitor_data = clean_env("VJ_ENGINE_YOUTUBE_VISITOR_DATA")

    if raw_extractor_args:
        extractor_args.extend(shlex.split(raw_extractor_args))

    if visitor_data:
        extractor_args.append(f"youtube:visitor_data={visitor_data}")

    return replace(
        config,
        cookies_file=config.cookies_file
        or clean_env("VJ_ENGINE_YOUTUBE_COOKIES_FILE"),
        cookies_from_browser=config.cookies_from_browser
        or clean_env("VJ_ENGINE_YOUTUBE_COOKIES_FROM_BROWSER"),
        extractor_args=tuple(dict.fromkeys(arg for arg in extractor_args if arg)),
        impersonate=config.impersonate
        or clean_env("VJ_ENGINE_YOUTUBE_IMPERSONATE"),
        sleep_requests_seconds=config.sleep_requests_seconds
        if config.sleep_requests_seconds is not None
        else clean_env_float("VJ_ENGINE_YOUTUBE_SLEEP_REQUESTS"),
    )


def youtube_auth_payload(config: YouTubeProviderConfig) -> dict[str, object]:
    return {
        "cookiesFileConfigured": bool(config.cookies_file),
        "cookiesFromBrowserConfigured": bool(config.cookies_from_browser),
        "extractorArgsConfigured": bool(config.extractor_args),
        "extractorArgsCount": len(config.extractor_args),
        "impersonateConfigured": bool(config.impersonate),
        "sleepRequestsConfigured": config.sleep_requests_seconds is not None,
    }


def sanitize_youtube_error(
    message: str,
    config: YouTubeProviderConfig | None = None,
) -> str:
    values = list(sensitive_youtube_values(config))
    sanitized = message

    for value in values:
        sanitized = sanitized.replace(value, "[youtube-secret]")

    return sanitized


def sensitive_youtube_values(
    config: YouTubeProviderConfig | None = None,
) -> tuple[str, ...]:
    values = [os.environ.get(key, "") for key in YOUTUBE_SECRET_ENV_KEYS]

    if config:
        expanded_cookie_path = (
            str(Path(config.cookies_file).expanduser()) if config.cookies_file else ""
        )
        values.extend(
            [
                config.cookies_file or "",
                expanded_cookie_path,
                config.cookies_from_browser or "",
                *config.extractor_args,
            ]
        )

    return tuple(value for value in values if value)


def clean_env(key: str) -> str | None:
    value = os.environ.get(key, "").strip()
    return value or None


def clean_env_float(key: str) -> float | None:
    value = clean_env(key)

    if value is None:
        return None

    try:
        return max(0.0, float(value))
    except ValueError:
        raise ProviderError(f"{key} must be a number.") from None


class YtDlpClient:
    def __init__(
        self,
        executable: Path | None = None,
        config: YouTubeProviderConfig | None = None,
    ) -> None:
        self.executable = (executable or resolve_ytdlp()).resolve()
        self.config = youtube_config_from_environment(
            config or YouTubeProviderConfig()
        )
        self.js_runtime = self.config.js_runtime or resolve_ytdlp_js_runtime()
        self._last_call_at = 0.0

    def version(self) -> str:
        completed = self._run(["--version"], timeout_seconds=15)
        return completed.stdout.strip()

    def search(self, query: str, limit: int) -> list[ProviderCandidate]:
        search_target = f"ytsearch{max(1, min(limit, 25))}:{query}"
        completed = self._run(
            [
                "--no-config",
                *self._request_args(),
                "--skip-download",
                "--flat-playlist",
                "--dump-json",
                search_target,
            ],
            timeout_seconds=self.config.search_timeout_seconds,
        )
        return [
            candidate_from_ytdlp(raw)
            for raw in parse_json_lines(completed.stdout)
            if raw.get("id")
        ]

    def probe_url(self, url: str) -> ProviderCandidate:
        canonical_url = canonicalize_youtube_url(url)
        completed = self._run(
            [
                "--no-config",
                *self._request_args(),
                "--skip-download",
                "--no-playlist",
                "--dump-single-json",
                canonical_url,
            ],
            timeout_seconds=self.config.timeout_seconds,
        )
        return candidate_from_ytdlp(json.loads(completed.stdout))

    def download(self, url: str, quarantine_dir: Path) -> ProviderDownload:
        canonical_url = canonicalize_youtube_url(url)
        quarantine_dir.mkdir(parents=True, exist_ok=True)
        output_template = quarantine_dir / "source.%(ext)s"
        completed = self._run(
            [
                "--no-config",
                *self._request_args(),
                "--no-playlist",
                "--restrict-filenames",
                "--windows-filenames",
                "--format",
                YOUTUBE_DOWNLOAD_FORMAT,
                "--merge-output-format",
                "mp4",
                "--write-info-json",
                "--output",
                str(output_template),
                "--print",
                "after_move:filepath",
                canonical_url,
            ],
            timeout_seconds=self.config.download_timeout_seconds,
        )
        media_path = resolve_downloaded_media(quarantine_dir, completed.stdout)
        info_json_path = next(quarantine_dir.glob("source.info.json"), None)
        metadata = (
            compact_ytdlp_metadata(read_info_json(info_json_path))
            if info_json_path
            else {}
        )

        return ProviderDownload(
            provider_id=YOUTUBE_PROVIDER_ID,
            download_id=download_id_for_url(canonical_url),
            source_url=canonical_url,
            quarantine_path=quarantine_dir,
            media_path=media_path,
            info_json_path=info_json_path,
            metadata=metadata,
        )

    def _run(
        self,
        args: list[str],
        timeout_seconds: int,
    ) -> subprocess.CompletedProcess[str]:
        self._throttle()
        command = [str(self.executable), *self._js_runtime_args(), *args]
        last_error: ProviderError | None = None

        for attempt in range(self.config.retries + 1):
            try:
                completed = run_process_group_command(command, timeout_seconds)
            except subprocess.TimeoutExpired as error:
                last_error = ProviderError(f"yt-dlp timed out after {timeout_seconds}s")
            else:
                if completed.returncode == 0:
                    return completed

                stderr = sanitize_youtube_error(completed.stderr.strip(), self.config)
                last_error = ProviderError(
                    f"yt-dlp failed with exit code {completed.returncode}: {stderr[:500]}"
                )

            if attempt < self.config.retries:
                time.sleep(min(2**attempt, 5))

        raise last_error or ProviderError("yt-dlp failed")

    def _throttle(self) -> None:
        elapsed = time.monotonic() - self._last_call_at
        delay = max(0, self.config.min_delay_seconds - elapsed)

        if delay:
            time.sleep(delay)

        self._last_call_at = time.monotonic()

    def _js_runtime_args(self) -> list[str]:
        return ["--js-runtimes", self.js_runtime] if self.js_runtime else []

    def _request_args(self) -> list[str]:
        args: list[str] = []

        if self.config.cookies_file:
            args.extend(["--cookies", str(Path(self.config.cookies_file).expanduser())])

        if self.config.cookies_from_browser:
            args.extend(["--cookies-from-browser", self.config.cookies_from_browser])

        if self.config.impersonate:
            args.extend(["--impersonate", self.config.impersonate])

        if self.config.sleep_requests_seconds is not None:
            args.extend(
                [
                    "--sleep-requests",
                    trim_float(self.config.sleep_requests_seconds),
                ]
            )

        for extractor_arg in self.config.extractor_args:
            args.extend(["--extractor-args", extractor_arg])

        return args


def run_process_group_command(
    command: list[str],
    timeout_seconds: int,
) -> subprocess.CompletedProcess[str]:
    process = subprocess.Popen(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        start_new_session=True,
        text=True,
    )

    try:
        stdout, stderr = process.communicate(timeout=timeout_seconds)
    except subprocess.TimeoutExpired:
        terminate_process_group(process)
        raise
    except BaseException:
        terminate_process_group(process)
        raise

    return subprocess.CompletedProcess(
        args=command,
        returncode=process.returncode,
        stdout=stdout,
        stderr=stderr,
    )


def terminate_process_group(process: subprocess.Popen[str]) -> None:
    if process.poll() is not None:
        return

    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        return

    try:
        process.wait(timeout=3)
        return
    except subprocess.TimeoutExpired:
        pass

    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        return

    try:
        process.wait(timeout=3)
    except subprocess.TimeoutExpired:
        pass


class YouTubeProvider:
    provider_id = YOUTUBE_PROVIDER_ID
    priority = 40

    def __init__(
        self,
        client: YouTubeClient | None = None,
        blocklist: ProviderBlocklist | None = None,
        config: YouTubeProviderConfig | None = None,
    ) -> None:
        self.config = youtube_config_from_environment(
            config or YouTubeProviderConfig()
        )
        self.client = client or YtDlpClient(config=self.config)
        self.blocklist = blocklist or ProviderBlocklist()
        self.enabled = self.config.enabled

    def tool_payload(self) -> dict[str, object]:
        executable = resolve_ytdlp()
        return {
            "provider": self.provider_id,
            "yt_dlp": {
                "path": str(executable),
                "exists": executable.is_file(),
                "version": self.client.version(),
                "native_homebrew": str(executable).startswith("/opt/homebrew/"),
                "js_runtime": resolve_ytdlp_js_runtime(),
                "auth": youtube_auth_payload(self.config),
            },
        }

    def plan_queries(self, style: str = "techno") -> list[str]:
        return plan_visual_queries(style)

    def search(self, query: str, limit: int | None = None) -> list[ProviderCandidate]:
        candidates = self.client.search(query, limit or self.config.max_results)
        return [
            candidate
            for candidate in candidates
            if not candidate_is_active_live_stream(candidate)
            and not self.blocklist.is_blocked(candidate)
            and not candidate_has_negative_keyword(candidate)
            and not candidate_fails_party_quality(candidate)
        ]

    def probe(self, url: str) -> ProviderCandidate:
        candidate = self.client.probe_url(url)

        if candidate_is_active_live_stream(candidate):
            raise ProviderError(
                f"YouTube candidate is an active live stream: {candidate.external_id}"
            )

        if self.blocklist.is_blocked(candidate):
            raise ProviderError(
                f"YouTube candidate is blocklisted: {candidate.external_id}"
            )

        if candidate_has_negative_keyword(candidate):
            raise ProviderError(
                "YouTube candidate is excluded by curation filters: "
                f"{candidate.external_id}"
            )

        if candidate_fails_party_quality(candidate):
            raise ProviderError(
                "YouTube candidate is excluded by party quality filters: "
                f"{candidate.external_id}"
            )

        return candidate

    def download_to_quarantine(
        self,
        url: str,
        data_dir: Path | None = None,
    ) -> ProviderDownload:
        candidate = self.probe(url)
        runtime_paths = ensure_runtime_paths(data_dir)
        quarantine_dir = (
            Path(runtime_paths.cache)
            / "downloads"
            / self.provider_id
            / download_id_for_url(candidate.url)
        )
        return self.client.download(candidate.url, quarantine_dir)

    def download_and_ingest(
        self,
        url: str,
        data_dir: Path | None = None,
    ) -> tuple[ProviderDownload, IngestResult]:
        runtime_paths = ensure_runtime_paths(data_dir)

        try:
            download = self.download_to_quarantine(url, data_dir)
        except ProviderError as error:
            record_download_error(Path(runtime_paths.database), url, str(error))
            raise

        record_download(Path(runtime_paths.database), download, "downloaded", None)
        result = ingest_files(
            [download.media_path],
            IngestOptions(
                data_dir=data_dir,
                provider_id=self.provider_id,
                min_width=self.config.min_width,
                min_height=self.config.min_height,
                min_motion=self.config.min_motion,
                min_scene_cuts=self.config.min_scene_cuts,
                source_url=download.source_url,
                source_metadata=download.metadata,
            ),
        )[0]
        record_download(
            Path(runtime_paths.database),
            download,
            "ingested" if result.status in {"ready", "duplicate"} else "error",
            result.asset_id,
            result.error_message,
        )
        return download, result

    def download_candidate(
        self,
        candidate: ProviderCandidate,
        data_dir: Path | None = None,
    ) -> IngestResult:
        return self.download_and_ingest(candidate.url, data_dir)[1]


def resolve_ytdlp() -> Path:
    executable = Path(os.environ.get("VJ_ENGINE_YTDLP", DEFAULT_YTDLP)).expanduser()

    if not executable.is_file() or not os.access(executable, os.X_OK):
        raise ProviderError(
            f"yt-dlp executable is not available: {executable}. "
            "Install it with /opt/homebrew/bin/brew install yt-dlp."
        )

    return executable.resolve()


def resolve_ytdlp_js_runtime() -> str | None:
    configured = os.environ.get("VJ_ENGINE_YTDLP_JS_RUNTIME")

    if configured:
        return None if configured.lower() == "none" else configured

    node_path = shutil.which("node")

    if not node_path:
        return None

    return f"node:{Path(node_path).resolve()}"


def canonicalize_youtube_url(raw_url: str) -> str:
    parsed = urlparse(raw_url)

    if parsed.scheme not in {"http", "https"}:
        raise ProviderError("Only http/https YouTube URLs are supported.")

    host = parsed.netloc.lower()

    if host not in YOUTUBE_HOSTS:
        raise ProviderError(f"Unsupported YouTube host: {parsed.netloc}")

    if host == "youtu.be":
        video_id = parsed.path.strip("/").split("/", 1)[0]
    elif parsed.path == "/watch":
        video_id = parse_qs(parsed.query).get("v", [""])[0]
    elif parsed.path.startswith("/shorts/") or parsed.path.startswith("/embed/"):
        video_id = parsed.path.strip("/").split("/", 1)[1].split("/", 1)[0]
    else:
        raise ProviderError(f"Unsupported YouTube URL path: {parsed.path}")

    if not is_valid_video_id(video_id):
        raise ProviderError("Invalid YouTube video id.")

    return f"https://www.youtube.com/watch?v={video_id}"


def is_valid_video_id(video_id: str) -> bool:
    allowed = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-"
    return len(video_id) == 11 and all(character in allowed for character in video_id)


def candidate_from_ytdlp(raw: dict[str, Any]) -> ProviderCandidate:
    external_id = str(raw.get("id") or raw.get("display_id") or "")

    if not external_id:
        raise ProviderError("yt-dlp result does not contain a video id.")

    url = str(raw.get("webpage_url") or raw.get("original_url") or raw.get("url") or "")

    if is_valid_video_id(url):
        url = f"https://www.youtube.com/watch?v={url}"
    elif not url.startswith("http"):
        url = f"https://www.youtube.com/watch?v={external_id}"
    else:
        url = canonicalize_youtube_url(url)

    return ProviderCandidate(
        provider_id=YOUTUBE_PROVIDER_ID,
        external_id=external_id,
        title=str(raw.get("title") or external_id),
        url=url,
        duration_seconds=to_float(raw.get("duration")),
        channel=optional_string(raw.get("channel") or raw.get("uploader")),
        channel_id=optional_string(raw.get("channel_id") or raw.get("uploader_id")),
        thumbnail_url=optional_string(raw.get("thumbnail")),
        view_count=to_int(raw.get("view_count")),
        raw=compact_ytdlp_metadata(raw),
    )


def candidate_is_active_live_stream(candidate: ProviderCandidate) -> bool:
    raw = candidate.raw if isinstance(candidate.raw, dict) else {}
    live_status = str(raw.get("live_status") or "").strip().lower()

    return raw.get("is_live") is True or live_status in {"is_live", "is_upcoming"}


def parse_json_lines(output: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []

    for line in output.splitlines():
        if not line.strip():
            continue

        payload = json.loads(line)

        if isinstance(payload, dict):
            rows.append(payload)

    return rows


def plan_visual_queries(style: str) -> list[str]:
    return list(build_query_plan(style).queries)


def resolve_downloaded_media(quarantine_dir: Path, stdout: str) -> Path:
    candidates = [
        Path(line.strip())
        for line in stdout.splitlines()
        if line.strip() and not line.startswith("[")
    ]
    candidates.extend(quarantine_dir.glob("source.*"))

    for candidate in candidates:
        resolved = candidate.expanduser().resolve()

        if (
            resolved.is_file()
            and resolved.parent == quarantine_dir.resolve()
            and resolved.suffix.lower() in {".mp4", ".webm", ".mkv", ".mov"}
            and not resolved.name.endswith(".info.json")
        ):
            return resolved

    raise ProviderError("yt-dlp did not produce a quarantined media file.")


def read_info_json(path: Path) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as handle:
        payload = json.load(handle)

    return payload if isinstance(payload, dict) else {}


def compact_ytdlp_metadata(raw: dict[str, Any]) -> dict[str, Any]:
    allowed_keys = [
        "id",
        "title",
        "webpage_url",
        "original_url",
        "duration",
        "is_live",
        "live_status",
        "channel",
        "channel_id",
        "uploader",
        "uploader_id",
        "upload_date",
        "thumbnail",
        "view_count",
        "license",
        "extractor",
        "extractor_key",
        "age_limit",
    ]
    return {key: raw[key] for key in allowed_keys if key in raw and raw[key] is not None}


def download_id_for_url(url: str) -> str:
    digest = hashlib.sha256(canonicalize_youtube_url(url).encode("utf-8"))
    return f"yt_{digest.hexdigest()[:24]}"


def record_download(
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


def record_download_error(database_path: Path, url: str, error_message: str) -> None:
    canonical_url = canonicalize_youtube_url(url)

    with database_session(database_path) as connection:
        connection.execute(
            """
            INSERT INTO downloads (
              id, asset_id, provider_id, source_url, status, error_message,
              metadata_json, updated_at
            )
            VALUES (?, NULL, ?, ?, 'error', ?, '{}', CURRENT_TIMESTAMP)
            ON CONFLICT(provider_id, source_url) DO UPDATE SET
              status = 'error',
              error_message = excluded.error_message,
              updated_at = CURRENT_TIMESTAMP
            """,
            (
                download_id_for_url(canonical_url),
                YOUTUBE_PROVIDER_ID,
                canonical_url,
                error_message[:1000],
            ),
        )


def provider_blocklist_from_database(database_path: Path) -> ProviderBlocklist:
    with database_session(database_path) as connection:
        rows = connection.execute(
            """
            SELECT kind, value
            FROM provider_blocklist
            WHERE provider_id = ?
            """,
            (YOUTUBE_PROVIDER_ID,),
        ).fetchall()

    values = {"video_id": set(), "channel_id": set(), "channel": set(), "keyword": set()}

    for row in rows:
        values.setdefault(row["kind"], set()).add(row["value"])

    return ProviderBlocklist(
        video_ids=frozenset(values["video_id"]),
        channel_ids=frozenset(values["channel_id"]),
        channels=frozenset(value.lower() for value in values["channel"]),
        keywords=frozenset(values["keyword"]),
    )


def add_provider_blocklist_entry(
    database_path: Path,
    *,
    kind: str,
    value: str,
    reason: str | None = None,
) -> dict[str, str]:
    allowed_kinds = {"video_id", "channel_id", "channel", "keyword"}

    if kind not in allowed_kinds:
        raise ProviderError(f"Unsupported blocklist kind: {kind}")

    normalized_value = (
        value.strip().lower()
        if kind in {"channel", "keyword"}
        else value.strip()
    )

    if not normalized_value:
        raise ProviderError("Blocklist value must not be empty.")

    entry_hash = hashlib.sha256(f"{kind}:{normalized_value}".encode("utf-8"))
    entry_id = f"block_{entry_hash.hexdigest()[:24]}"

    with database_session(database_path) as connection:
        connection.execute(
            """
            INSERT OR REPLACE INTO provider_blocklist (
              id, provider_id, kind, value, reason
            )
            VALUES (?, ?, ?, ?, ?)
            """,
            (entry_id, YOUTUBE_PROVIDER_ID, kind, normalized_value, reason),
        )

    return {"id": entry_id, "kind": kind, "value": normalized_value}


def youtube_provider_smoke() -> dict[str, object]:
    provider = YouTubeProvider(config=YouTubeProviderConfig(min_delay_seconds=0))
    return {
        "ok": True,
        "tool": provider.tool_payload(),
        "queries": provider.plan_queries("techno"),
        "canonical_url": canonicalize_youtube_url(
            "https://youtu.be/dQw4w9WgXcQ"
        ),
    }


def to_float(value: object) -> float | None:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def trim_float(value: float) -> str:
    return f"{value:.3f}".rstrip("0").rstrip(".")


def to_int(value: object) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def optional_string(value: object) -> str | None:
    return str(value) if value is not None and str(value) else None


def download_payload(
    download: ProviderDownload,
    ingest_result: IngestResult | None = None,
) -> dict[str, Any]:
    payload = download.to_dict()

    if ingest_result:
        payload["ingest"] = asdict(ingest_result)

    return payload
