from __future__ import annotations

import unittest

from vj_engine.curator import CuratorConfig
from vj_engine.curator_stock_paging import stock_page_for_curator


class CuratorStockPagingTests(unittest.TestCase):
    def test_event_set_pool_uses_its_attempt_as_stock_page(self) -> None:
        config = CuratorConfig(source_metadata={"pool_attempt": 7})

        self.assertEqual(stock_page_for_curator(config), 7)

    def test_event_set_track_uses_its_rotation_as_stock_page(self) -> None:
        config = CuratorConfig(source_metadata={"track_query_rotation": 23})

        self.assertEqual(stock_page_for_curator(config), 23)
