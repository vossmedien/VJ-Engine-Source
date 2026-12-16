from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from vj_engine.runtime import build_smoke_payload, ensure_runtime_paths


class RuntimePathTests(unittest.TestCase):
    def test_ensure_runtime_paths_creates_expected_directories(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            paths = ensure_runtime_paths(Path(temporary_directory))

            self.assertTrue(Path(paths.root).is_dir())
            self.assertTrue(Path(paths.cache).is_dir())
            self.assertTrue(Path(paths.logs).is_dir())
            self.assertTrue(Path(paths.temp).is_dir())

    def test_smoke_payload_matches_contract(self) -> None:
        payload = build_smoke_payload()

        self.assertEqual(payload["ok"], True)
        self.assertEqual(payload["app"], "vj-engine")
        self.assertEqual(payload["process"], "python-worker")
        self.assertIn("architecture", payload)
        self.assertIn("paths", payload)


if __name__ == "__main__":
    unittest.main()
