from __future__ import annotations

import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from vj_engine import __main__ as worker_main


class ProviderCliExitCodeTests(unittest.TestCase):
    def test_live_provider_readiness_returns_nonzero_when_report_is_not_ok(self) -> None:
        report = {
            "ok": False,
            "summary": {"unavailableProviderIds": ["youtube"]},
        }

        with patch.object(worker_main, "provider_readiness_report", return_value=report):
            stdout = io.StringIO()
            with redirect_stdout(stdout):
                exit_code = worker_main.main(["providers", "readiness", "--live"])

        self.assertEqual(exit_code, 1)
        self.assertFalse(json.loads(stdout.getvalue())["ok"])

    def test_live_discovery_audit_returns_nonzero_when_report_is_not_ok(self) -> None:
        report = {
            "ok": False,
            "blockedProviderIds": ["pexels"],
        }

        with patch.object(worker_main, "live_discovery_audit_report", return_value=report):
            stdout = io.StringIO()
            with redirect_stdout(stdout):
                exit_code = worker_main.main(["providers", "discovery-audit", "--live"])

        self.assertEqual(exit_code, 1)
        self.assertFalse(json.loads(stdout.getvalue())["ok"])

    def test_stored_discovery_audit_writes_private_json_report(self) -> None:
        report = {"ok": True, "sampleCount": 4037, "stalePositiveCount": 0}

        with tempfile.TemporaryDirectory() as temporary_directory, patch.object(
            worker_main,
            "stored_discovery_audit_report",
            return_value=report,
        ):
            report_path = Path(temporary_directory) / "reports" / "audit.json"
            stdout = io.StringIO()
            with redirect_stdout(stdout):
                exit_code = worker_main.main(
                    [
                        "providers",
                        "stored-audit",
                        "--report-json",
                        str(report_path),
                    ]
                )

            self.assertEqual(exit_code, 0)
            self.assertEqual(json.loads(report_path.read_text()), report)
            self.assertEqual(report_path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(json.loads(stdout.getvalue()), report)


if __name__ == "__main__":
    unittest.main()
