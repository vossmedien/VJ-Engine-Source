from __future__ import annotations

import json
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from vj_engine.curator import offline_library_summary
from vj_engine.ingest import create_test_video
from vj_engine.media_tools import resolve_media_tools
from vj_engine.server_service import (
    ServerServiceConfig,
    create_server_runtime,
    read_or_create_server_token,
)
from vj_engine.sync import LibraryImportOptions, import_library_bundle


class ServerServiceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tools = resolve_media_tools()

    def test_auth_status_upload_export_backup_and_offline_import(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            data_dir = root / "server-data"
            export_dir = root / "exports"
            player_dir = root / "player-data"
            token = "transport-test-token-with-at-least-32-characters"
            source_path = root / "party-source.mp4"
            create_test_video(
                source_path,
                pattern="testsrc2",
                duration_seconds=1.5,
                tools=self.tools,
            )
            runtime = create_server_runtime(
                ServerServiceConfig(
                    data_dir=data_dir,
                    export_dir=export_dir,
                    token=token,
                    max_upload_bytes=32 * 1024 * 1024,
                )
            ).start()

            try:
                health = request_json(runtime.base_url, "/health")
                unauthorized = request_json(
                    runtime.base_url,
                    "/v1/status",
                    expected_status=401,
                )
                status = request_json(
                    runtime.base_url,
                    "/v1/status",
                    token=token,
                )

                self.assertTrue(health["ok"])
                self.assertEqual(unauthorized["error"], "unauthorized")
                self.assertTrue(status["service"]["authenticated"])
                self.assertFalse(status["service"]["aiWorkerConfigured"])
                self.assertIn("delta-bundle-export", status["service"]["capabilities"])
                self.assertNotIn(token, json.dumps(status))

                upload = request_json(
                    runtime.base_url,
                    "/v1/uploads/party-source.mp4",
                    token=token,
                    method="PUT",
                    raw_body=source_path.read_bytes(),
                    content_type="video/mp4",
                    expected_status=202,
                )
                ingest_job = wait_for_http_job(
                    runtime.base_url, token, upload["job"]["id"]
                )

                self.assertEqual(
                    ingest_job["status"],
                    "completed",
                    msg=json.dumps(ingest_job, sort_keys=True),
                )
                self.assertEqual(ingest_job["kind"], "upload-ingest")
                self.assertGreaterEqual(
                    offline_library_summary(data_dir)["ready_count"], 1
                )

                export = request_json(
                    runtime.base_url,
                    "/v1/jobs/export",
                    token=token,
                    method="POST",
                    json_body={"limit": 1},
                    expected_status=202,
                )
                export_job = wait_for_http_job(
                    runtime.base_url, token, export["job"]["id"]
                )
                artifact_name = export_job["metadata"]["artifact"]
                bundle_bytes = request_bytes(
                    runtime.base_url,
                    f"/v1/exports/{artifact_name}",
                    token,
                )
                bundle_path = root / "downloaded-library.zip"
                bundle_path.write_bytes(bundle_bytes)
                imported = import_library_bundle(
                    LibraryImportOptions(data_dir=player_dir, bundle_path=bundle_path)
                )

                self.assertEqual(export_job["status"], "completed")
                self.assertFalse(export_job["metadata"]["delta"])
                self.assertIsNotNone(export_job["metadata"]["syncCursor"])
                self.assertGreater(len(bundle_bytes), 1000)
                self.assertEqual(imported["imported_count"], 1)
                self.assertEqual(
                    offline_library_summary(player_dir)["network_required"], False
                )

                backup = request_json(
                    runtime.base_url,
                    "/v1/backups",
                    token=token,
                    method="POST",
                    json_body={},
                    expected_status=201,
                )
                backup_bytes = request_bytes(
                    runtime.base_url,
                    f"/v1/backups/{backup['artifact']}",
                    token,
                )
                job_log = request_text(
                    runtime.base_url,
                    f"/v1/jobs/{ingest_job['id']}/log",
                    token,
                )

                self.assertGreater(len(backup_bytes), 0)
                self.assertNotIn(token, job_log)
                self.assertEqual(
                    (data_dir / "server-runtime" / "server-jobs.json").stat().st_mode
                    & 0o777,
                    0o600,
                )
            finally:
                runtime.close()

    def test_rejects_traversal_invalid_provider_and_unconfigured_ai(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            token = "transport-test-token-with-at-least-32-characters"
            runtime = create_server_runtime(
                ServerServiceConfig(
                    data_dir=root / "data",
                    export_dir=root / "exports",
                    token=token,
                    max_upload_bytes=1024 * 1024,
                )
            ).start()

            try:
                traversal = request_json(
                    runtime.base_url,
                    "/v1/uploads/%2e%2e%2fsecret.mp4",
                    token=token,
                    method="PUT",
                    raw_body=b"video",
                    expected_status=400,
                )
                invalid_provider = request_json(
                    runtime.base_url,
                    "/v1/jobs/discovery",
                    token=token,
                    method="POST",
                    json_body={"providers": ["shell"]},
                    expected_status=400,
                )
                ai = request_json(
                    runtime.base_url,
                    "/v1/jobs/ai",
                    token=token,
                    method="POST",
                    json_body={},
                    expected_status=501,
                )
                invalid_cursor = request_json(
                    runtime.base_url,
                    "/v1/jobs/export",
                    token=token,
                    method="POST",
                    json_body={"updatedAfter": "not-a-date"},
                    expected_status=400,
                )

                self.assertEqual(traversal["error"], "invalid_upload_filename")
                self.assertEqual(invalid_provider["error"], "invalid_provider")
                self.assertEqual(ai["error"], "ai_worker_not_configured")
                self.assertEqual(invalid_cursor["error"], "invalid_sync_cursor")
            finally:
                runtime.close()

    def test_server_token_is_private_and_stable(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            token_path = Path(temporary_directory) / "config" / "server-token"
            first = read_or_create_server_token(token_path)
            second = read_or_create_server_token(token_path)

            self.assertEqual(first, second)
            self.assertGreaterEqual(len(first), 32)
            self.assertEqual(token_path.stat().st_mode & 0o777, 0o600)

    def test_configured_ai_worker_is_queued_and_request_is_cleaned(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            worker = root / "ai-worker.py"
            worker.write_text(
                "import json\n"
                "print(json.dumps({'ok': True, 'status': 'completed', "
                "'assetId': 'asset_ai_test', 'providerId': 'ai-google'}))\n",
                encoding="utf-8",
            )
            token = "transport-test-token-with-at-least-32-characters"
            runtime = create_server_runtime(
                ServerServiceConfig(
                    data_dir=root / "data",
                    export_dir=root / "exports",
                    token=token,
                    ai_worker_command=(sys.executable, str(worker)),
                )
            ).start()

            try:
                status = request_json(runtime.base_url, "/v1/status", token=token)
                missing_confirmation = request_json(
                    runtime.base_url,
                    "/v1/jobs/ai",
                    token=token,
                    method="POST",
                    json_body={"prompt": "test"},
                    expected_status=400,
                )
                started = request_json(
                    runtime.base_url,
                    "/v1/jobs/ai",
                    token=token,
                    method="POST",
                    json_body={
                        "prompt": "Moving private party visuals",
                        "confirmedCost": True,
                        "mock": True,
                        "trackContext": {"title": "Test", "bpm": 120},
                    },
                    expected_status=202,
                )
                completed = wait_for_http_job(
                    runtime.base_url,
                    token,
                    started["job"]["id"],
                )
                deadline = time.monotonic() + 2
                while any(runtime.request_dir.iterdir()) and time.monotonic() < deadline:
                    time.sleep(0.02)

                self.assertTrue(status["service"]["aiWorkerConfigured"])
                self.assertIn("ai-video-jobs", status["service"]["capabilities"])
                self.assertEqual(
                    missing_confirmation["error"], "cost_confirmation_required"
                )
                self.assertEqual(completed["status"], "completed")
                self.assertEqual(completed["result"]["assetId"], "asset_ai_test")
                self.assertEqual(completed["metadata"]["estimatedCostUsd"], 0.8)
                self.assertFalse(any(runtime.request_dir.iterdir()))
            finally:
                runtime.close()


def request_json(
    base_url: str,
    path: str,
    *,
    token: str = "",
    method: str = "GET",
    json_body: dict | None = None,
    raw_body: bytes | None = None,
    content_type: str = "application/json",
    expected_status: int = 200,
) -> dict:
    body = raw_body
    if json_body is not None:
        body = json.dumps(json_body).encode("utf-8")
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
        with urllib.request.urlopen(request, timeout=30) as response:
            status = response.status
            payload = response.read()
    except urllib.error.HTTPError as error:
        try:
            status = error.code
            payload = error.read()
        finally:
            error.close()
    if status != expected_status:
        raise AssertionError(
            f"expected HTTP {expected_status}, got {status}: {payload!r}"
        )
    return json.loads(payload)


def request_bytes(base_url: str, path: str, token: str) -> bytes:
    request = urllib.request.Request(
        f"{base_url}{path}",
        headers={"authorization": f"Bearer {token}"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


def request_text(base_url: str, path: str, token: str) -> str:
    return request_bytes(base_url, path, token).decode("utf-8")


def wait_for_http_job(
    base_url: str,
    token: str,
    job_id: str,
    timeout: float = 60,
) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        payload = request_json(base_url, f"/v1/jobs/{job_id}", token=token)
        job = payload["job"]
        if job["status"] in {"completed", "failed", "cancelled", "interrupted"}:
            return job
        time.sleep(0.1)
    raise AssertionError(f"server job {job_id} did not finish")


if __name__ == "__main__":
    unittest.main()
