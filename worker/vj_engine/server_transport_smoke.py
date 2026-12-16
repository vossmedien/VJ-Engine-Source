from __future__ import annotations

import json
import shutil
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from .curator import offline_library_summary
from .ingest import create_test_video
from .media_tools import resolve_media_tools
from .server_service import (
    ServerServiceConfig,
    create_server_runtime,
    read_or_create_server_token,
)
from .sync import LibraryImportOptions, import_library_bundle


def run_server_transport_smoke() -> dict[str, Any]:
    with tempfile.TemporaryDirectory() as temporary_directory:
        root = Path(temporary_directory)
        data_dir = root / "server-data"
        export_dir = root / "exports"
        player_dir = root / "player-data"
        token_path = root / "server-token"
        token = read_or_create_server_token(token_path)
        node_executable = shutil.which("node")
        ai_worker_script = (
            Path(__file__).resolve().parents[2]
            / "scripts"
            / "server-ai-video-worker.mjs"
        )
        if not node_executable or not ai_worker_script.is_file():
            raise RuntimeError("bundled_server_ai_worker_missing")
        source_path = root / "server-upload.mp4"
        discovery_source_path = root / "server-discovery.mp4"
        delta_source_path = root / "server-delta.mp4"
        create_test_video(
            source_path,
            pattern="testsrc2",
            duration_seconds=1.5,
            tools=resolve_media_tools(),
        )
        create_test_video(
            discovery_source_path,
            pattern="smptebars",
            duration_seconds=1.4,
            tools=resolve_media_tools(),
        )
        create_test_video(
            delta_source_path,
            pattern="testsrc",
            duration_seconds=1.3,
            tools=resolve_media_tools(),
        )
        runtime = create_server_runtime(
            ServerServiceConfig(
                data_dir=data_dir,
                export_dir=export_dir,
                token=token,
                max_upload_bytes=32 * 1024 * 1024,
                ai_worker_command=(node_executable, str(ai_worker_script)),
            )
        ).start()

        try:
            health_status, health = json_request(runtime.base_url, "/health")
            unauthorized_status, unauthorized = json_request(
                runtime.base_url,
                "/v1/status",
            )
            status_code, status = json_request(
                runtime.base_url,
                "/v1/status",
                token=token,
            )
            upload_status, upload = json_request(
                runtime.base_url,
                "/v1/uploads/server-upload.mp4",
                token=token,
                method="PUT",
                raw_body=source_path.read_bytes(),
                content_type="video/mp4",
            )
            upload_job = wait_for_job(runtime.base_url, token, upload["job"]["id"])
            discovery_target = shutil.copy2(
                discovery_source_path,
                runtime.upload_dir / discovery_source_path.name,
            )
            Path(discovery_target).chmod(0o600)
            discovery_status, discovery = json_request(
                runtime.base_url,
                "/v1/jobs/discovery",
                token=token,
                method="POST",
                json_body={
                    "providers": ["local-folder"],
                    "style": "techno+club",
                    "targetCount": 2,
                    "maxDownloads": 1,
                    "perQueryLimit": 2,
                },
            )
            discovery_job = wait_for_job(
                runtime.base_url,
                token,
                discovery["job"]["id"],
            )
            time.sleep(1.1)
            export_status, export = json_request(
                runtime.base_url,
                "/v1/jobs/export",
                token=token,
                method="POST",
                json_body={"limit": 1},
            )
            export_job = wait_for_job(runtime.base_url, token, export["job"]["id"])
            artifact = str(export_job["metadata"]["artifact"])
            download_status, bundle_bytes = raw_request(
                runtime.base_url,
                f"/v1/exports/{artifact}",
                token=token,
            )
            bundle_path = root / "downloaded.zip"
            bundle_path.write_bytes(bundle_bytes)
            imported = import_library_bundle(
                LibraryImportOptions(data_dir=player_dir, bundle_path=bundle_path)
            )
            offline = offline_library_summary(player_dir)
            sync_cursor = str(export_job["metadata"]["syncCursor"])
            delta_upload_status, delta_upload = json_request(
                runtime.base_url,
                "/v1/uploads/server-delta.mp4",
                token=token,
                method="PUT",
                raw_body=delta_source_path.read_bytes(),
                content_type="video/mp4",
            )
            delta_upload_job = wait_for_job(
                runtime.base_url,
                token,
                delta_upload["job"]["id"],
            )
            delta_export_status, delta_export = json_request(
                runtime.base_url,
                "/v1/jobs/export",
                token=token,
                method="POST",
                json_body={"updatedAfter": sync_cursor},
            )
            delta_export_job = wait_for_job(
                runtime.base_url,
                token,
                delta_export["job"]["id"],
            )
            delta_artifact = str(delta_export_job["metadata"]["artifact"])
            delta_download_status, delta_bundle_bytes = raw_request(
                runtime.base_url,
                f"/v1/exports/{delta_artifact}",
                token=token,
            )
            delta_bundle_path = root / "delta-downloaded.zip"
            delta_bundle_path.write_bytes(delta_bundle_bytes)
            delta_imported = import_library_bundle(
                LibraryImportOptions(
                    data_dir=player_dir,
                    bundle_path=delta_bundle_path,
                )
            )
            delta_repeated = import_library_bundle(
                LibraryImportOptions(
                    data_dir=player_dir,
                    bundle_path=delta_bundle_path,
                )
            )
            delta_offline = offline_library_summary(player_dir)
            backup_status, backup = json_request(
                runtime.base_url,
                "/v1/backups",
                token=token,
                method="POST",
                json_body={},
            )
            backup_download_status, backup_bytes = raw_request(
                runtime.base_url,
                f"/v1/backups/{backup['artifact']}",
                token=token,
            )
            ai_status, ai = json_request(
                runtime.base_url,
                "/v1/jobs/ai",
                token=token,
                method="POST",
                json_body={
                    "prompt": "Moving geometric party visuals with strong rhythm",
                    "title": "Server AI Transport Smoke",
                    "seconds": 3,
                    "aspectRatio": "16:9",
                    "confirmedCost": True,
                    "mock": True,
                    "trackContext": {
                        "title": "Transport Smoke",
                        "artist": "VJ Engine QA",
                        "bpm": 120,
                        "contextSummary": "Energetic private party set",
                    },
                },
            )
            ai_job = wait_for_job(runtime.base_url, token, ai["job"]["id"])
            wait_for_request_cleanup(runtime.request_dir)
            active_jobs = [
                job
                for job in runtime.jobs.list_jobs()
                if job["status"] in {"queued", "running"}
            ]
            report = {
                "ok": bool(
                    health_status == 200
                    and health.get("ok")
                    and unauthorized_status == 401
                    and unauthorized.get("error") == "unauthorized"
                    and status_code == 200
                    and status.get("service", {}).get("authenticated")
                    and upload_status == 202
                    and upload_job["status"] == "completed"
                    and discovery_status == 202
                    and discovery_job["status"] == "completed"
                    and export_status == 202
                    and export_job["status"] == "completed"
                    and download_status == 200
                    and imported["imported_count"] == 1
                    and offline["ready_count"] >= 1
                    and offline["network_required"] is False
                    and delta_upload_status == 202
                    and delta_upload_job["status"] == "completed"
                    and delta_export_status == 202
                    and delta_export_job["status"] == "completed"
                    and delta_export_job["metadata"]["delta"] is True
                    and delta_download_status == 200
                    and delta_imported["imported_count"] == 1
                    and delta_repeated["imported_count"] == 0
                    and delta_offline["ready_count"] == 2
                    and backup_status == 201
                    and backup_download_status == 200
                    and len(backup_bytes) > 0
                    and ai_status == 202
                    and ai_job["status"] == "completed"
                    and ai_job.get("result", {}).get("ok") is True
                    and ai_job.get("result", {}).get("providerId") == "ai-google"
                    and status.get("service", {}).get("aiWorkerConfigured") is True
                    and "ai-video-jobs"
                    in status.get("service", {}).get("capabilities", [])
                    and not active_jobs
                ),
                "transport": {
                    "healthStatus": health_status,
                    "unauthorizedStatus": unauthorized_status,
                    "authenticatedStatus": status_code,
                    "loopback": runtime.address[0] in {"127.0.0.1", "::1"},
                    "apiVersion": status.get("apiVersion"),
                },
                "upload": {
                    "status": upload_status,
                    "bytes": upload.get("upload", {}).get("bytes"),
                    "sha256Present": len(upload.get("upload", {}).get("sha256", ""))
                    == 64,
                    "jobStatus": upload_job["status"],
                },
                "discovery": {
                    "status": discovery_status,
                    "jobStatus": discovery_job["status"],
                    "providers": discovery_job["metadata"].get("providers", []),
                    "readyCount": offline_library_summary(data_dir)["ready_count"],
                },
                "sync": {
                    "exportStatus": export_status,
                    "jobStatus": export_job["status"],
                    "downloadStatus": download_status,
                    "bundleBytes": len(bundle_bytes),
                    "importedCount": imported["imported_count"],
                    "offlineReadyCount": offline["ready_count"],
                    "networkRequired": offline["network_required"],
                    "delta": {
                        "cursorPresent": bool(sync_cursor),
                        "uploadStatus": delta_upload_status,
                        "uploadJobStatus": delta_upload_job["status"],
                        "exportStatus": delta_export_status,
                        "exportJobStatus": delta_export_job["status"],
                        "downloadStatus": delta_download_status,
                        "bundleBytes": len(delta_bundle_bytes),
                        "importedCount": delta_imported["imported_count"],
                        "repeatImportedCount": delta_repeated["imported_count"],
                        "offlineReadyCount": delta_offline["ready_count"],
                    },
                },
                "backup": {
                    "createStatus": backup_status,
                    "downloadStatus": backup_download_status,
                    "bytes": len(backup_bytes),
                },
                "ai": {
                    "status": ai_status,
                    "configured": status.get("service", {}).get("aiWorkerConfigured"),
                    "jobStatus": ai_job["status"],
                    "assetId": ai_job.get("result", {}).get("assetId"),
                    "mock": ai_job.get("result", {}).get("mock"),
                },
                "security": {
                    "tokenFileMode": oct(token_path.stat().st_mode & 0o777),
                    "tokenLeaked": token in json.dumps(status),
                    "activeJobCount": len(active_jobs),
                    "requestFilesRemaining": len(list(runtime.request_dir.glob("*"))),
                },
            }
        finally:
            runtime.close()

        report["cleanup"] = {
            "serverThreadAlive": bool(runtime.thread and runtime.thread.is_alive()),
            "activeJobCount": len(
                [
                    job
                    for job in runtime.jobs.list_jobs()
                    if job["status"] in {"queued", "running"}
                ]
            ),
        }
        report["ok"] = bool(
            report["ok"]
            and not report["cleanup"]["serverThreadAlive"]
            and report["cleanup"]["activeJobCount"] == 0
            and report["security"]["tokenFileMode"] == "0o600"
            and not report["security"]["tokenLeaked"]
            and report["security"]["requestFilesRemaining"] == 0
        )
        return report


def wait_for_request_cleanup(request_dir: Path, timeout: float = 5) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not any(request_dir.iterdir()):
            return
        time.sleep(0.05)
    raise TimeoutError("server AI request file was not cleaned up")


def json_request(
    base_url: str,
    path: str,
    *,
    token: str = "",
    method: str = "GET",
    json_body: dict[str, Any] | None = None,
    raw_body: bytes | None = None,
    content_type: str = "application/json",
) -> tuple[int, dict[str, Any]]:
    body = raw_body
    if json_body is not None:
        body = json.dumps(json_body).encode("utf-8")
    status, payload = raw_request(
        base_url,
        path,
        token=token,
        method=method,
        body=body,
        content_type=content_type,
    )
    return status, json.loads(payload)


def raw_request(
    base_url: str,
    path: str,
    token: str = "",
    *,
    method: str = "GET",
    body: bytes | None = None,
    content_type: str = "application/json",
) -> tuple[int, bytes]:
    headers = {"content-type": content_type}
    if token:
        headers["authorization"] = f"Bearer {token}"
    request = urllib.request.Request(
        f"{base_url}{path}",
        data=body,
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        try:
            return error.code, error.read()
        finally:
            error.close()


def wait_for_job(
    base_url: str,
    token: str,
    job_id: str,
    timeout: float = 60,
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        _status, payload = json_request(
            base_url,
            f"/v1/jobs/{job_id}",
            token=token,
        )
        job = payload["job"]
        if job["status"] in {"completed", "failed", "cancelled", "interrupted"}:
            return job
        time.sleep(0.1)
    raise TimeoutError(f"server job {job_id} did not finish")
