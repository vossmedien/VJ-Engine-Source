from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from vj_engine.server_ops import (
    build_server_status,
    run_server_smoke,
    write_status_page,
)


class ServerOpsTests(unittest.TestCase):
    def test_server_status_reports_configured_secrets_without_values(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            secret_env = {
                "PEXELS_API_KEY": "pexels-secret-value",
                "PIXABAY_API_KEY": "pixabay-secret-value",
                "GEMINI_API_KEY": "gemini-secret-value",
            }

            with patch.dict(os.environ, secret_env, clear=False):
                report = build_server_status(data_dir=Path(temporary_directory))

            text = json.dumps(report, sort_keys=True)
            self.assertTrue(report["ok"])
            self.assertIn("PEXELS_API_KEY", text)
            self.assertIn("PIXABAY_API_KEY", text)
            self.assertIn("GEMINI_API_KEY", text)
            self.assertNotIn("SPOTIFY_CLIENT_ID", text)
            self.assertNotIn("SPOTIFY_CLIENT_SECRET", text)
            self.assertNotIn("pexels-secret-value", text)
            self.assertNotIn("pixabay-secret-value", text)
            self.assertNotIn("gemini-secret-value", text)
            self.assertEqual(report["player_required"], False)
            self.assertEqual(report["live_output_required"], False)

    def test_status_page_is_secret_free_html(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            output = root / "status" / "index.html"

            with patch.dict(os.environ, {"PEXELS_API_KEY": "hidden-value"}):
                report = build_server_status(data_dir=root / "data")
                page = write_status_page(report, output)

            html = output.read_text(encoding="utf-8")
            self.assertTrue(page["ok"])
            self.assertIn("VJ Engine Server Status", html)
            self.assertIn("PEXELS_API_KEY", html)
            self.assertNotIn("hidden-value", html)

    def test_server_smoke_fills_and_imports_player_cache(self) -> None:
        payload = run_server_smoke()

        self.assertTrue(payload["ok"])
        self.assertTrue(payload["headless"]["ok"])
        self.assertTrue(payload["server_status"]["ok"])
        self.assertTrue(payload["status_page"]["ok"])
        self.assertGreaterEqual(payload["import"]["imported_count"], 2)
        self.assertGreaterEqual(payload["offline_player"]["ready_count"], 2)
        self.assertEqual(payload["offline_player"]["network_required"], False)


if __name__ == "__main__":
    unittest.main()
