from __future__ import annotations

import sys
import tempfile
import time
import unittest
from pathlib import Path

from vj_engine.server_jobs import ServerJobManager, redact_server_text


class ServerJobManagerTests(unittest.TestCase):
    def test_job_output_is_redacted_persisted_and_parsed(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            environment = {
                "PATH": "",
                "SERVICE_API_KEY": "server-secret-value",
            }
            manager = ServerJobManager(root, environment=environment)
            job = manager.submit(
                "probe",
                [
                    sys.executable,
                    "-c",
                    (
                        "import json; "
                        "print('server-secret-value'); "
                        "print(json.dumps({'ok': True, 'count': 2}))"
                    ),
                ],
            )
            completed = wait_for_job(manager, job["id"])
            log = manager.read_log(job["id"])
            state_text = (root / "server-jobs.json").read_text(encoding="utf-8")

            self.assertEqual(completed["status"], "completed")
            self.assertEqual(completed["result"], {"ok": True, "count": 2})
            self.assertIn("[redacted]", log or "")
            self.assertNotIn("server-secret-value", log or "")
            self.assertNotIn("server-secret-value", state_text)
            self.assertEqual((root / "server-jobs.json").stat().st_mode & 0o777, 0o600)
            self.assertEqual(manager.log_path(job["id"]).stat().st_mode & 0o777, 0o600)
            manager.shutdown()

    def test_running_process_group_can_be_cancelled(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            manager = ServerJobManager(Path(temporary_directory))
            job = manager.submit(
                "long-probe",
                [
                    sys.executable,
                    "-c",
                    "import time; print('ready', flush=True); time.sleep(30)",
                ],
            )
            wait_for_status(manager, job["id"], "running")
            manager.cancel(job["id"], grace_seconds=0.2)
            cancelled = wait_for_job(manager, job["id"])

            self.assertEqual(cancelled["status"], "cancelled")
            self.assertTrue(cancelled["cancel_requested"])
            self.assertIn(cancelled["signal"], {"SIGTERM", "SIGKILL"})
            manager.shutdown()

    def test_failed_job_preserves_structured_error_and_exit_code(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            manager = ServerJobManager(Path(temporary_directory))
            job = manager.submit(
                "failed-probe",
                [
                    sys.executable,
                    "-c",
                    (
                        "import json, sys; "
                        "print(json.dumps({'ok': False, 'status': 'error', "
                        "'error': 'provider spend cap'})); sys.exit(7)"
                    ),
                ],
            )
            failed = wait_for_job(manager, job["id"])

            self.assertEqual(failed["status"], "failed")
            self.assertEqual(failed["return_code"], 7)
            self.assertIsNone(failed["signal"])
            self.assertEqual(failed["result"]["error"], "provider spend cap")
            self.assertEqual(failed["error"], "worker_exit_7: provider spend cap")
            manager.shutdown()

    def test_redacts_bearer_headers_and_signed_query_values(self) -> None:
        rendered = redact_server_text(
            (
                "Authorization: Bearer abcdefghijk "
                "https://example.test/file?token=secret-token&x-goog-signature=signed"
            ),
            {},
        )

        self.assertNotIn("abcdefghijk", rendered)
        self.assertNotIn("secret-token", rendered)
        self.assertNotIn("signed", rendered)
        self.assertGreaterEqual(rendered.count("[redacted]"), 3)


def wait_for_status(
    manager: ServerJobManager,
    job_id: str,
    status: str,
    timeout: float = 5,
) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        job = manager.get(job_id)
        if job and job["status"] == status:
            return job
        time.sleep(0.02)
    raise AssertionError(f"job {job_id} did not reach {status}")


def wait_for_job(
    manager: ServerJobManager,
    job_id: str,
    timeout: float = 30,
) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        job = manager.get(job_id)
        if job and job["status"] in {"completed", "failed", "cancelled", "interrupted"}:
            return job
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


if __name__ == "__main__":
    unittest.main()
