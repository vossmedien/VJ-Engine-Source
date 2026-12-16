from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import sys
import threading
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

from .runtime import ensure_runtime_paths
from .server_jobs import ServerJobManager, redact_server_text
from .server_ops import build_server_status
from .sync import normalize_sync_cursor


SERVER_API_VERSION = 1
MAX_JSON_BYTES = 64 * 1024
DEFAULT_MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024
ALLOWED_VIDEO_SUFFIXES = {
    ".avi",
    ".m4v",
    ".mkv",
    ".mov",
    ".mp4",
    ".mpeg",
    ".mpg",
    ".webm",
}
ALLOWED_PROVIDERS = {"local-folder", "youtube", "pexels", "pixabay"}


@dataclass(frozen=True)
class ServerServiceConfig:
    data_dir: Path
    export_dir: Path
    token: str
    host: str = "127.0.0.1"
    port: int = 0
    max_upload_bytes: int = DEFAULT_MAX_UPLOAD_BYTES
    python_executable: str = sys.executable
    ai_worker_command: tuple[str, ...] | None = None


class VJServerRuntime:
    def __init__(self, config: ServerServiceConfig) -> None:
        validate_server_config(config)
        self.config = normalized_config(config)
        self.paths = ensure_runtime_paths(self.config.data_dir)
        self.export_dir = self.config.export_dir
        self.upload_dir = Path(self.paths.root) / "inbox" / "server"
        self.backup_dir = Path(self.paths.root) / "backups" / "server"
        self.request_dir = Path(self.paths.root) / "server-runtime" / "requests"
        self.access_log_path = Path(self.paths.logs) / "server-access.log"
        self.export_dir.mkdir(parents=True, exist_ok=True)
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.backup_dir.mkdir(parents=True, exist_ok=True)
        self.request_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.request_dir.chmod(0o700)
        self.environment = worker_environment()
        self.jobs = ServerJobManager(
            Path(self.paths.root) / "server-runtime",
            environment=self.environment,
        )
        self.httpd = ThreadingHTTPServer(
            (self.config.host, self.config.port),
            server_handler(self),
        )
        self.httpd.daemon_threads = True
        self.thread: threading.Thread | None = None
        self._access_log_lock = threading.Lock()

    @property
    def address(self) -> tuple[str, int]:
        host, port = self.httpd.server_address[:2]
        return str(host), int(port)

    @property
    def base_url(self) -> str:
        host, port = self.address
        display_host = "127.0.0.1" if host in {"0.0.0.0", "::"} else host
        return f"http://{display_host}:{port}"

    def start(self) -> VJServerRuntime:
        if self.thread and self.thread.is_alive():
            return self
        self.thread = threading.Thread(
            target=self.httpd.serve_forever,
            daemon=True,
            name="vj-server-http",
        )
        self.thread.start()
        return self

    def serve_forever(self) -> None:
        try:
            self.httpd.serve_forever()
        finally:
            self.httpd.server_close()
            self.jobs.shutdown()

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.jobs.shutdown()
        if self.thread:
            self.thread.join(timeout=3)

    def submit_upload(self, target: Path, metadata: dict[str, Any]) -> dict[str, Any]:
        command = [
            self.config.python_executable,
            "-m",
            "vj_engine",
            "ingest",
            str(target),
            "--data-dir",
            str(self.config.data_dir),
            "--provider",
            "local-folder",
            "--json",
        ]
        return self.jobs.submit("upload-ingest", command, metadata)

    def submit_discovery(self, payload: dict[str, Any]) -> dict[str, Any]:
        style = clean_text(payload.get("style"), "techno+crowd+dancer", 240)
        target_count = bounded_int(payload.get("targetCount"), 1, 100, 8)
        max_downloads = bounded_int(payload.get("maxDownloads"), 1, 100, 8)
        per_query_limit = bounded_int(payload.get("perQueryLimit"), 1, 30, 8)
        cache_quota_mb = bounded_int(payload.get("cacheQuotaMb"), 64, 102400, 4096)
        raw_providers = payload.get("providers")
        providers = (
            [str(item) for item in raw_providers]
            if isinstance(raw_providers, list)
            else ["pexels", "pixabay", "youtube"]
        )
        providers = list(dict.fromkeys(providers))
        invalid = [
            provider for provider in providers if provider not in ALLOWED_PROVIDERS
        ]
        if invalid or not providers:
            raise ValueError("invalid_provider")

        command = [
            self.config.python_executable,
            "-m",
            "vj_engine",
            "headless",
            "run",
            "--data-dir",
            str(self.config.data_dir),
            "--style",
            style,
            "--target-count",
            str(target_count),
            "--max-downloads",
            str(max_downloads),
            "--per-query-limit",
            str(per_query_limit),
            "--cache-quota-mb",
            str(cache_quota_mb),
        ]
        for provider in providers:
            command.extend(("--provider", provider))
        if "local-folder" in providers:
            command.extend(("--local-path", str(self.upload_dir)))

        export_name = ""
        if bool(payload.get("exportBundle")):
            export_name = artifact_name("library", ".zip")
            command.extend(("--export", str(self.export_dir / export_name)))

        return self.jobs.submit(
            "discovery",
            command,
            {
                "cacheQuotaMb": cache_quota_mb,
                "export": export_name or None,
                "maxDownloads": max_downloads,
                "providers": providers,
                "style": style,
                "targetCount": target_count,
            },
        )

    def submit_export(self, payload: dict[str, Any]) -> dict[str, Any]:
        limit = bounded_int(payload.get("limit"), 0, 10000, 0)
        minimum_quality = bounded_float(payload.get("minQualityScore"), 0, 1, 0)
        updated_after = normalize_sync_cursor(payload.get("updatedAfter"))
        sync_cursor = datetime.now(UTC).isoformat()
        output_name = artifact_name("library", ".zip")
        output_path = self.export_dir / output_name
        command = [
            self.config.python_executable,
            "-m",
            "vj_engine",
            "sync",
            "export",
            "--data-dir",
            str(self.config.data_dir),
            "--output",
            str(output_path),
            "--min-quality-score",
            str(minimum_quality),
        ]
        if limit:
            command.extend(("--limit", str(limit)))
        if updated_after:
            command.extend(("--updated-after", updated_after))
        return self.jobs.submit(
            "bundle-export",
            command,
            {
                "artifact": output_name,
                "delta": bool(updated_after),
                "limit": limit,
                "minQualityScore": minimum_quality,
                "syncCursor": sync_cursor,
                "updatedAfter": updated_after,
            },
        )

    def submit_ai(self, payload: dict[str, Any]) -> dict[str, Any]:
        worker_command = self.config.ai_worker_command
        if not worker_command:
            raise RuntimeError("ai_worker_not_configured")
        if payload.get("confirmedCost") is not True:
            raise ValueError("cost_confirmation_required")

        prompt = clean_text(payload.get("prompt"), "", 2000)
        seconds = bounded_int(payload.get("seconds"), 3, 10, 8)
        model = clean_text(
            payload.get("model"),
            "gemini-omni-flash-preview",
            120,
        )
        aspect_ratio = str(payload.get("aspectRatio") or "16:9")
        if aspect_ratio not in {"16:9", "9:16"}:
            raise ValueError("invalid_aspect_ratio")

        request_id = f"serverai_{uuid.uuid4().hex}"
        request_path = self.request_dir / f"{request_id}.json"
        request_payload = {
            "id": request_id,
            "prompt": prompt,
            "title": clean_optional_text(payload.get("title"), 160),
            "model": model,
            "seconds": seconds,
            "aspectRatio": aspect_ratio,
            "mock": payload.get("mock") is True,
            "confirmedCost": True,
            "trackContext": clean_track_context(payload.get("trackContext")),
        }
        descriptor = os.open(
            request_path,
            os.O_WRONLY | os.O_CREAT | os.O_EXCL,
            0o600,
        )
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump(request_payload, handle, sort_keys=True)
            handle.write("\n")

        command = [
            *worker_command,
            "--request-json",
            str(request_path),
            "--data-dir",
            str(self.config.data_dir),
            "--python-executable",
            self.config.python_executable,
        ]
        try:
            return self.jobs.submit(
                "ai-video",
                command,
                {
                    "aiRequestId": request_id,
                    "aspectRatio": aspect_ratio,
                    "estimatedCostUsd": round(seconds * 0.1, 2),
                    "mock": request_payload["mock"],
                    "model": model,
                    "seconds": seconds,
                },
                cleanup_paths=(request_path,),
            )
        except Exception:
            request_path.unlink(missing_ok=True)
            raise

    def create_backup(self) -> dict[str, Any]:
        source_path = Path(self.paths.database)
        output_name = artifact_name("library-backup", ".sqlite3")
        output_path = self.backup_dir / output_name
        temporary_path = output_path.with_suffix(".sqlite3.tmp")
        temporary_path.unlink(missing_ok=True)

        source = sqlite3.connect(source_path)
        target = sqlite3.connect(temporary_path)
        try:
            source.backup(target)
        finally:
            target.close()
            source.close()
        temporary_path.chmod(0o600)
        temporary_path.replace(output_path)
        output_path.chmod(0o600)
        return {
            "ok": True,
            "artifact": output_name,
            "bytes": output_path.stat().st_size,
            "createdAt": datetime.now(UTC).isoformat(),
        }

    def status(self) -> dict[str, Any]:
        report = build_server_status(
            data_dir=self.config.data_dir,
            export_dir=self.export_dir,
        )
        return {
            **report,
            "apiVersion": SERVER_API_VERSION,
            "service": {
                "host": self.address[0],
                "port": self.address[1],
                "authenticated": True,
                "maxUploadBytes": self.config.max_upload_bytes,
                "capabilities": [
                    "status",
                    "discovery-jobs",
                    "upload-ingest",
                    "bundle-export",
                    "delta-bundle-export",
                    "bundle-download",
                    "database-backup",
                    "job-cancel",
                    "redacted-job-logs",
                    *(
                        ["ai-video-jobs"]
                        if self.config.ai_worker_command
                        else []
                    ),
                ],
                "aiWorkerConfigured": bool(self.config.ai_worker_command),
            },
            "serverJobs": self.jobs.list_jobs(),
        }

    def log_access(self, message: str) -> None:
        rendered = redact_server_text(message, self.environment)
        with self._access_log_lock:
            descriptor = os.open(
                self.access_log_path,
                os.O_WRONLY | os.O_CREAT | os.O_APPEND,
                0o600,
            )
            with os.fdopen(descriptor, "a", encoding="utf-8") as handle:
                handle.write(f"{datetime.now(UTC).isoformat()} {rendered}\n")


def server_handler(runtime: VJServerRuntime) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        server_version = "VJEngineServer/1"
        sys_version = ""

        def do_GET(self) -> None:  # noqa: N802
            path = urlparse(self.path).path
            if path == "/health":
                self.send_json(
                    HTTPStatus.OK,
                    {"ok": True, "role": "headless-curator", "apiVersion": 1},
                )
                return
            if not self.authorized():
                return
            if path == "/v1/status":
                self.send_json(HTTPStatus.OK, runtime.status())
                return
            if path == "/v1/jobs":
                self.send_json(
                    HTTPStatus.OK, {"ok": True, "jobs": runtime.jobs.list_jobs()}
                )
                return
            if path.startswith("/v1/jobs/") and path.endswith("/log"):
                job_id = path.removeprefix("/v1/jobs/").removesuffix("/log").strip("/")
                log = runtime.jobs.read_log(job_id)
                if log is None:
                    self.send_error_json(HTTPStatus.NOT_FOUND, "job_not_found")
                else:
                    self.send_bytes(
                        HTTPStatus.OK, log.encode("utf-8"), "text/plain; charset=utf-8"
                    )
                return
            if path.startswith("/v1/jobs/"):
                job_id = path.removeprefix("/v1/jobs/").strip("/")
                job = runtime.jobs.get(job_id)
                if job is None:
                    self.send_error_json(HTTPStatus.NOT_FOUND, "job_not_found")
                else:
                    self.send_json(HTTPStatus.OK, {"ok": True, "job": job})
                return
            if path == "/v1/exports":
                self.send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "artifacts": list_artifacts(runtime.export_dir, ".zip"),
                    },
                )
                return
            if path.startswith("/v1/exports/"):
                self.send_artifact(
                    runtime.export_dir, path.removeprefix("/v1/exports/"), ".zip"
                )
                return
            if path == "/v1/backups":
                self.send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "artifacts": list_artifacts(runtime.backup_dir, ".sqlite3"),
                    },
                )
                return
            if path.startswith("/v1/backups/"):
                self.send_artifact(
                    runtime.backup_dir,
                    path.removeprefix("/v1/backups/"),
                    ".sqlite3",
                )
                return
            self.send_error_json(HTTPStatus.NOT_FOUND, "route_not_found")

        def do_POST(self) -> None:  # noqa: N802
            if not self.authorized():
                return
            path = urlparse(self.path).path
            try:
                if path == "/v1/jobs/discovery":
                    job = runtime.submit_discovery(self.read_json())
                    self.send_json(HTTPStatus.ACCEPTED, {"ok": True, "job": job})
                    return
                if path == "/v1/jobs/export":
                    job = runtime.submit_export(self.read_json())
                    self.send_json(HTTPStatus.ACCEPTED, {"ok": True, "job": job})
                    return
                if path == "/v1/jobs/ai":
                    if not runtime.config.ai_worker_command:
                        self.send_error_json(
                            HTTPStatus.NOT_IMPLEMENTED,
                            "ai_worker_not_configured",
                        )
                        return
                    job = runtime.submit_ai(self.read_json())
                    self.send_json(HTTPStatus.ACCEPTED, {"ok": True, "job": job})
                    return
                if path == "/v1/backups":
                    self.send_json(HTTPStatus.CREATED, runtime.create_backup())
                    return
                if path.startswith("/v1/jobs/") and path.endswith("/cancel"):
                    job_id = (
                        path.removeprefix("/v1/jobs/")
                        .removesuffix("/cancel")
                        .strip("/")
                    )
                    job = runtime.jobs.cancel(job_id)
                    if job is None:
                        self.send_error_json(HTTPStatus.NOT_FOUND, "job_not_found")
                    else:
                        self.send_json(HTTPStatus.OK, {"ok": True, "job": job})
                    return
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
                return
            self.send_error_json(HTTPStatus.NOT_FOUND, "route_not_found")

        def do_PUT(self) -> None:  # noqa: N802
            if not self.authorized():
                return
            path = urlparse(self.path).path
            if not path.startswith("/v1/uploads/"):
                self.send_error_json(HTTPStatus.NOT_FOUND, "route_not_found")
                return
            try:
                upload = self.receive_upload(path.removeprefix("/v1/uploads/"))
                job = runtime.submit_upload(upload["path"], upload["metadata"])
                self.send_json(
                    HTTPStatus.ACCEPTED,
                    {"ok": True, "upload": upload["public"], "job": job},
                )
            except ValueError as error:
                status = (
                    HTTPStatus.REQUEST_ENTITY_TOO_LARGE
                    if str(error) == "upload_too_large"
                    else HTTPStatus.BAD_REQUEST
                )
                self.send_error_json(status, str(error))

        def receive_upload(self, raw_name: str) -> dict[str, Any]:
            filename = unquote(raw_name)
            if (
                not safe_artifact_name(filename)
                or Path(filename).suffix.lower() not in ALLOWED_VIDEO_SUFFIXES
            ):
                raise ValueError("invalid_upload_filename")
            content_length = parse_content_length(self.headers.get("content-length"))
            if content_length > runtime.config.max_upload_bytes:
                raise ValueError("upload_too_large")

            unique_name = (
                f"{Path(filename).stem}-{uuid.uuid4().hex[:12]}"
                f"{Path(filename).suffix.lower()}"
            )
            target = runtime.upload_dir / unique_name
            temporary = target.with_suffix(target.suffix + ".part")
            digest = hashlib.sha256()
            remaining = content_length
            descriptor = os.open(
                temporary,
                os.O_WRONLY | os.O_CREAT | os.O_EXCL,
                0o600,
            )
            try:
                with os.fdopen(descriptor, "wb") as handle:
                    while remaining:
                        chunk = self.rfile.read(min(1024 * 1024, remaining))
                        if not chunk:
                            raise ValueError("upload_incomplete")
                        handle.write(chunk)
                        digest.update(chunk)
                        remaining -= len(chunk)
                temporary.replace(target)
                target.chmod(0o600)
            except Exception:
                temporary.unlink(missing_ok=True)
                target.unlink(missing_ok=True)
                raise

            public = {
                "filename": unique_name,
                "bytes": content_length,
                "sha256": digest.hexdigest(),
            }
            return {
                "path": target,
                "public": public,
                "metadata": {**public, "originalFilename": filename},
            }

        def read_json(self) -> dict[str, Any]:
            raw_length = self.headers.get("content-length")
            if raw_length is None:
                return {}
            length = parse_content_length(raw_length)
            if length > MAX_JSON_BYTES:
                raise ValueError("json_body_too_large")
            if length == 0:
                return {}
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as error:
                raise ValueError("invalid_json") from error
            if not isinstance(payload, dict):
                raise ValueError("invalid_json")
            return payload

        def authorized(self) -> bool:
            authorization = self.headers.get("authorization", "")
            supplied = authorization.removeprefix("Bearer ").strip()
            if authorization.startswith("Bearer ") and hmac.compare_digest(
                supplied,
                runtime.config.token,
            ):
                return True
            self.send_error_json(HTTPStatus.UNAUTHORIZED, "unauthorized")
            return False

        def send_artifact(self, root: Path, raw_name: str, suffix: str) -> None:
            filename = unquote(raw_name)
            if not safe_artifact_name(filename) or not filename.endswith(suffix):
                self.send_error_json(HTTPStatus.BAD_REQUEST, "invalid_artifact")
                return
            target = root / filename
            if not target.is_file():
                self.send_error_json(HTTPStatus.NOT_FOUND, "artifact_not_found")
                return
            content_type = (
                "application/zip" if suffix == ".zip" else "application/vnd.sqlite3"
            )
            self.send_bytes(HTTPStatus.OK, target.read_bytes(), content_type)

        def send_json(self, status: HTTPStatus, payload: dict[str, Any]) -> None:
            self.send_bytes(
                status,
                f"{json.dumps(payload, indent=2, sort_keys=True)}\n".encode("utf-8"),
                "application/json; charset=utf-8",
            )

        def send_error_json(self, status: HTTPStatus, error: str) -> None:
            self.send_json(status, {"ok": False, "error": error})

        def send_bytes(
            self, status: HTTPStatus, payload: bytes, content_type: str
        ) -> None:
            self.send_response(status)
            self.send_header("content-type", content_type)
            self.send_header("content-length", str(len(payload)))
            self.send_header("cache-control", "no-store")
            self.send_header("x-content-type-options", "nosniff")
            self.send_header("content-security-policy", "default-src 'none'")
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, format_string: str, *args: object) -> None:
            runtime.log_access(f"{self.client_address[0]} {format_string % args}")

    return Handler


def validate_server_config(config: ServerServiceConfig) -> None:
    if len(config.token) < 32:
        raise ValueError("server_token_too_short")
    if not (0 <= config.port <= 65535):
        raise ValueError("invalid_server_port")
    if config.max_upload_bytes < 1024:
        raise ValueError("invalid_upload_limit")
    if config.ai_worker_command is not None and (
        not config.ai_worker_command
        or any(not str(argument).strip() for argument in config.ai_worker_command)
    ):
        raise ValueError("invalid_ai_worker_command")


def normalized_config(config: ServerServiceConfig) -> ServerServiceConfig:
    return ServerServiceConfig(
        data_dir=config.data_dir.expanduser().resolve(),
        export_dir=config.export_dir.expanduser().resolve(),
        token=config.token,
        host=config.host,
        port=config.port,
        max_upload_bytes=config.max_upload_bytes,
        python_executable=config.python_executable,
        ai_worker_command=(
            tuple(config.ai_worker_command) if config.ai_worker_command else None
        ),
    )


def worker_environment() -> dict[str, str]:
    environment = dict(os.environ)
    worker_root = str(Path(__file__).resolve().parents[1])
    existing = environment.get("PYTHONPATH", "")
    entries = [worker_root, *existing.split(os.pathsep)] if existing else [worker_root]
    environment["PYTHONPATH"] = os.pathsep.join(dict.fromkeys(filter(None, entries)))
    return environment


def read_or_create_server_token(path: Path) -> str:
    target = path.expanduser().resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.is_file():
        token = target.read_text(encoding="utf-8").strip()
        if len(token) < 32:
            raise ValueError("server_token_too_short")
        target.chmod(0o600)
        return token
    token = secrets.token_urlsafe(36)
    descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        handle.write(f"{token}\n")
    return token


def create_server_runtime(config: ServerServiceConfig) -> VJServerRuntime:
    return VJServerRuntime(config)


def safe_artifact_name(value: str) -> bool:
    return (
        bool(value)
        and value == Path(value).name
        and "/" not in value
        and "\\" not in value
    )


def parse_content_length(value: str | None) -> int:
    if value is None:
        raise ValueError("content_length_required")
    try:
        length = int(value)
    except ValueError as error:
        raise ValueError("invalid_content_length") from error
    if length < 0:
        raise ValueError("invalid_content_length")
    return length


def clean_text(value: object, fallback: str, maximum: int) -> str:
    text = " ".join(str(value or fallback).split())
    if (
        not text
        or len(text) > maximum
        or any(ord(character) < 32 for character in text)
    ):
        raise ValueError("invalid_text")
    return text


def clean_optional_text(value: object, maximum: int) -> str | None:
    if value is None:
        return None
    text = " ".join(str(value).split())
    if not text:
        return None
    if len(text) > maximum or any(ord(character) < 32 for character in text):
        raise ValueError("invalid_text")
    return text


def clean_track_context(value: object) -> dict[str, Any]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError("invalid_track_context")
    context: dict[str, Any] = {}
    limits = {
        "trackId": 160,
        "providerId": 40,
        "title": 240,
        "artist": 240,
        "genre": 120,
        "contextSummary": 1200,
        "lyricsSummary": 1200,
    }
    for key, maximum in limits.items():
        text = clean_optional_text(value.get(key), maximum)
        if text:
            context[key] = text
    if value.get("bpm") is not None:
        context["bpm"] = bounded_float(value.get("bpm"), 20, 300, 120)
    return context


def bounded_int(value: object, minimum: int, maximum: int, fallback: int) -> int:
    try:
        number = int(value) if value is not None else fallback
    except (TypeError, ValueError) as error:
        raise ValueError("invalid_number") from error
    if not minimum <= number <= maximum:
        raise ValueError("invalid_number")
    return number


def bounded_float(
    value: object,
    minimum: float,
    maximum: float,
    fallback: float,
) -> float:
    try:
        number = float(value) if value is not None else fallback
    except (TypeError, ValueError) as error:
        raise ValueError("invalid_number") from error
    if not minimum <= number <= maximum:
        raise ValueError("invalid_number")
    return number


def artifact_name(prefix: str, suffix: str) -> str:
    timestamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    return f"{prefix}-{timestamp}-{uuid.uuid4().hex[:10]}{suffix}"


def list_artifacts(root: Path, suffix: str) -> list[dict[str, Any]]:
    artifacts = []
    for path in sorted(
        root.glob(f"*{suffix}"), key=lambda item: item.stat().st_mtime, reverse=True
    ):
        if not path.is_file():
            continue
        artifacts.append(
            {
                "name": path.name,
                "bytes": path.stat().st_size,
                "updatedAt": datetime.fromtimestamp(
                    path.stat().st_mtime, UTC
                ).isoformat(),
            }
        )
    return artifacts[:100]
