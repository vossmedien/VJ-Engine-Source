from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import threading
import time
import uuid
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any


MAX_CAPTURE_BYTES = 1024 * 1024
MAX_LOG_BYTES = 5 * 1024 * 1024
SECRET_QUERY_PATTERN = re.compile(
    r"(?i)([?&](?:api[_-]?key|key|token|signature|x-goog-signature|"
    r"x-goog-credential|visitor[_-]?data)=)[^&\s\"']+"
)
BEARER_PATTERN = re.compile(r"(?i)(authorization\s*[:=]\s*bearer\s+)[^\s\"']+")


def utc_now() -> str:
    return datetime.now(UTC).isoformat()


@dataclass
class ServerJob:
    id: str
    kind: str
    status: str
    created_at: str
    metadata: dict[str, Any] = field(default_factory=dict)
    started_at: str | None = None
    completed_at: str | None = None
    return_code: int | None = None
    signal: str | None = None
    result: dict[str, Any] | None = None
    error: str | None = None
    cancel_requested: bool = False

    def public_dict(self) -> dict[str, Any]:
        return asdict(self)


class ServerJobManager:
    def __init__(
        self,
        root: Path,
        *,
        environment: dict[str, str] | None = None,
        max_jobs: int = 100,
    ) -> None:
        self.root = root.expanduser().resolve()
        self.logs_dir = self.root / "logs"
        self.state_path = self.root / "server-jobs.json"
        self.logs_dir.mkdir(parents=True, exist_ok=True)
        self.environment = dict(environment or os.environ)
        self.max_jobs = max(10, max_jobs)
        self._jobs: dict[str, ServerJob] = {}
        self._processes: dict[str, subprocess.Popen[str]] = {}
        self._threads: dict[str, threading.Thread] = {}
        self._cleanup_paths: dict[str, tuple[Path, ...]] = {}
        self._lock = threading.RLock()
        self._load_state()

    def submit(
        self,
        kind: str,
        command: list[str],
        metadata: dict[str, Any] | None = None,
        *,
        cleanup_paths: tuple[Path, ...] = (),
    ) -> dict[str, Any]:
        job = ServerJob(
            id=f"serverjob_{uuid.uuid4().hex}",
            kind=kind,
            status="queued",
            created_at=utc_now(),
            metadata=dict(metadata or {}),
        )
        thread = threading.Thread(
            target=self._run,
            args=(job.id, list(command)),
            daemon=True,
            name=f"vj-server-{kind}",
        )

        with self._lock:
            self._jobs[job.id] = job
            self._threads[job.id] = thread
            self._cleanup_paths[job.id] = tuple(cleanup_paths)
            self._trim_jobs()
            self._persist()

        thread.start()
        return job.public_dict()

    def list_jobs(self) -> list[dict[str, Any]]:
        with self._lock:
            jobs = sorted(
                self._jobs.values(),
                key=lambda item: item.created_at,
                reverse=True,
            )
            return [job.public_dict() for job in jobs]

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return job.public_dict() if job else None

    def cancel(self, job_id: str, grace_seconds: float = 2.0) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            if job.status in {"completed", "failed", "cancelled", "interrupted"}:
                return job.public_dict()
            job.cancel_requested = True
            process = self._processes.get(job_id)
            self._persist()

        if process and process.poll() is None:
            terminate_process_group(process, grace_seconds)

        return self.get(job_id)

    def read_log(self, job_id: str, max_bytes: int = 64 * 1024) -> str | None:
        if job_id not in self._jobs:
            return None
        log_path = self.log_path(job_id)
        if not log_path.is_file():
            return ""
        size = log_path.stat().st_size
        with log_path.open("rb") as handle:
            handle.seek(max(0, size - max(1024, min(max_bytes, 1024 * 1024))))
            payload = handle.read()
        return payload.decode("utf-8", errors="replace")

    def log_path(self, job_id: str) -> Path:
        return self.logs_dir / f"{job_id}.log"

    def shutdown(self) -> None:
        with self._lock:
            active = [
                job.id
                for job in self._jobs.values()
                if job.status in {"queued", "running"}
            ]

        for job_id in active:
            self.cancel(job_id, grace_seconds=1.0)

        for thread in list(self._threads.values()):
            thread.join(timeout=3)

    def _run(self, job_id: str, command: list[str]) -> None:
        captured: list[str] = []
        captured_bytes = 0
        written_bytes = 0
        process: subprocess.Popen[str] | None = None
        log_path = self.log_path(job_id)

        try:
            with self._lock:
                job = self._jobs[job_id]
                if job.cancel_requested:
                    job.status = "cancelled"
                    job.completed_at = utc_now()
                    self._persist()
                    return
                job.status = "running"
                job.started_at = utc_now()
                self._persist()

            process = subprocess.Popen(
                command,
                env=self.environment,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                start_new_session=True,
            )
            with self._lock:
                self._processes[job_id] = process
                cancel_after_start = self._jobs[job_id].cancel_requested

            if cancel_after_start:
                terminate_process_group(process, 0.2)

            descriptor = os.open(
                log_path,
                os.O_WRONLY | os.O_CREAT | os.O_TRUNC,
                0o600,
            )
            with os.fdopen(descriptor, "w", encoding="utf-8") as log:
                if process.stdout:
                    with process.stdout:
                        for line in process.stdout:
                            clean_line = redact_server_text(line, self.environment)
                            if written_bytes < MAX_LOG_BYTES:
                                remaining = MAX_LOG_BYTES - written_bytes
                                rendered = clean_line.encode("utf-8")[
                                    :remaining
                                ].decode(
                                    "utf-8",
                                    errors="ignore",
                                )
                                log.write(rendered)
                                log.flush()
                                written_bytes += len(rendered.encode("utf-8"))
                            if captured_bytes < MAX_CAPTURE_BYTES:
                                remaining = MAX_CAPTURE_BYTES - captured_bytes
                                rendered = clean_line.encode("utf-8")[
                                    :remaining
                                ].decode(
                                    "utf-8",
                                    errors="ignore",
                                )
                                captured.append(rendered)
                                captured_bytes += len(rendered.encode("utf-8"))

                return_code = process.wait()

            output = "".join(captured)
            result = parse_last_json_object(output)

            with self._lock:
                job = self._jobs[job_id]
                job.return_code = return_code
                job.signal = process_signal(return_code)
                job.completed_at = utc_now()
                job.result = result
                if job.cancel_requested:
                    job.status = "cancelled"
                elif return_code == 0 and not result_reports_failure(result):
                    job.status = "completed"
                else:
                    job.status = "failed"
                    job.error = job_error(output, return_code, result)
                self._persist()
        except Exception as error:
            with self._lock:
                job = self._jobs[job_id]
                job.status = "cancelled" if job.cancel_requested else "failed"
                job.completed_at = utc_now()
                job.error = redact_server_text(str(error), self.environment)[:500]
                self._persist()
        finally:
            with self._lock:
                self._processes.pop(job_id, None)
                self._threads.pop(job_id, None)
                cleanup_paths = self._cleanup_paths.pop(job_id, ())
            for cleanup_path in cleanup_paths:
                cleanup_path.unlink(missing_ok=True)

    def _trim_jobs(self) -> None:
        if len(self._jobs) <= self.max_jobs:
            return
        removable = sorted(
            (
                job
                for job in self._jobs.values()
                if job.status not in {"queued", "running"}
            ),
            key=lambda item: item.created_at,
        )
        for job in removable[: max(0, len(self._jobs) - self.max_jobs)]:
            self._jobs.pop(job.id, None)
            self.log_path(job.id).unlink(missing_ok=True)

    def _persist(self) -> None:
        payload = {
            "version": 1,
            "jobs": [job.public_dict() for job in self._jobs.values()],
        }
        temporary = self.state_path.with_suffix(".tmp")
        temporary.write_text(
            f"{json.dumps(payload, indent=2, sort_keys=True)}\n",
            encoding="utf-8",
        )
        temporary.chmod(0o600)
        temporary.replace(self.state_path)
        self.state_path.chmod(0o600)

    def _load_state(self) -> None:
        if not self.state_path.is_file():
            return
        try:
            payload = json.loads(self.state_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return

        for raw in payload.get("jobs", []):
            if not isinstance(raw, dict):
                continue
            try:
                job = ServerJob(**raw)
            except TypeError:
                continue
            if job.status in {"queued", "running"}:
                job.status = "interrupted"
                job.completed_at = utc_now()
                job.error = "server_restarted"
            self._jobs[job.id] = job

        if self._jobs:
            self._persist()


def terminate_process_group(
    process: subprocess.Popen[str],
    grace_seconds: float,
) -> None:
    if process.poll() is not None:
        return
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    deadline = time.monotonic() + max(0.1, grace_seconds)
    while process.poll() is None and time.monotonic() < deadline:
        time.sleep(0.05)
    if process.poll() is None:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def redact_server_text(text: str, environment: dict[str, str]) -> str:
    redacted = text
    secret_values = sorted(
        {
            value
            for key, value in environment.items()
            if value
            and len(value) >= 6
            and any(
                marker in key.upper()
                for marker in ("KEY", "TOKEN", "SECRET", "PASSWORD")
            )
        },
        key=len,
        reverse=True,
    )
    for value in secret_values:
        redacted = redacted.replace(value, "[redacted]")
    redacted = BEARER_PATTERN.sub(r"\1[redacted]", redacted)
    return SECRET_QUERY_PATTERN.sub(r"\1[redacted]", redacted)


def parse_last_json_object(text: str) -> dict[str, Any] | None:
    decoder = json.JSONDecoder()
    result: dict[str, Any] | None = None
    for index, character in enumerate(text):
        if character != "{":
            continue
        try:
            value, _end = decoder.raw_decode(text[index:])
        except json.JSONDecodeError:
            continue
        if isinstance(value, dict):
            result = value
    return result


def result_reports_failure(result: dict[str, Any] | None) -> bool:
    if not result:
        return False
    if result.get("ok") is False:
        return True
    return result.get("status") in {"error", "cancelled", "failed"}


def process_signal(return_code: int) -> str | None:
    if return_code >= 0:
        return None
    try:
        return signal.Signals(-return_code).name
    except ValueError:
        return f"SIGNAL_{-return_code}"


def job_error(
    output: str,
    return_code: int,
    result: dict[str, Any] | None = None,
) -> str:
    lines = [line.strip() for line in output.splitlines() if line.strip()]
    structured_error = result.get("error") if isinstance(result, dict) else None
    detail = (
        str(structured_error)[:400]
        if structured_error
        else lines[-1][:400]
        if lines
        else "no worker output"
    )
    return f"worker_exit_{return_code}: {detail}"
