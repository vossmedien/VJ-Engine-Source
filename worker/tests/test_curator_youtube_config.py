from __future__ import annotations

import unittest

from vj_engine.curator import CuratorConfig, youtube_config_for_curator


class CuratorYoutubeConfigTests(unittest.TestCase):
    def test_set_autopilot_uses_short_youtube_download_timeout(self) -> None:
        config = youtube_config_for_curator(
            CuratorConfig(
                source_metadata={"operation_scope": "set-autopilot"},
            )
        )

        self.assertEqual(config.download_timeout_seconds, 45)
        self.assertEqual(config.retries, 1)
        self.assertEqual(config.search_timeout_seconds, 20)

    def test_manual_discovery_keeps_regular_youtube_download_timeout(self) -> None:
        config = youtube_config_for_curator(CuratorConfig())

        self.assertGreater(config.download_timeout_seconds, 120)


if __name__ == "__main__":
    unittest.main()
