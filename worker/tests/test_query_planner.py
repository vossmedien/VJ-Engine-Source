from __future__ import annotations

import unittest

from vj_engine.query_planner import build_query_plan


class QueryPlannerTests(unittest.TestCase):
    def test_party_profiles_prioritize_stock_friendly_people_queries(self) -> None:
        plan = build_query_plan("open,crowd,dancer,footage")

        self.assertEqual(
            plan.queries[:3],
            (
                "people dancing in nightclub footage",
                "dance celebrate people dancing footage",
                "people dancing party footage",
            ),
        )
        self.assertTrue(
            any("people dancing party footage" in query for query in plan.queries)
        )
        self.assertTrue(
            any("friends dancing party footage" in query for query in plan.queries)
        )

    def test_lastmile_profile_prioritizes_real_people_party_queries(self) -> None:
        plan = build_query_plan("lastmile,nightlife,crowd,dancer")
        joined = " ".join((plan.style, *plan.queries, *plan.positive_keywords))

        self.assertIn("lastmile", plan.style)
        self.assertTrue(
            any("real party people dancing footage" in query for query in plan.queries)
        )
        self.assertTrue(
            any("clubgoers dancing b roll footage" in query for query in plan.queries)
        )
        self.assertIn("people dancing party", joined)

    def test_freeform_party_prompt_starts_with_ready_yield_queries(self) -> None:
        plan = build_query_plan("real dance floor crowd party footage")

        self.assertEqual(
            plan.queries[:3],
            (
                "people dancing in nightclub footage",
                "dance celebrate people dancing footage",
                "people dancing party footage",
            ),
        )


if __name__ == "__main__":
    unittest.main()
