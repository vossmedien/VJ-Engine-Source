from __future__ import annotations

import unittest

from vj_engine.curator_filters import (
    candidate_is_excluded_by_keywords,
    candidate_matches_required_content,
)
from vj_engine.database import PIXABAY_PROVIDER_ID
from vj_engine.providers import ProviderCandidate
from vj_engine.query_planner import build_query_plan


class CuratorFilterTests(unittest.TestCase):
    def test_party_discovery_requires_content_match_for_network_candidates(
        self,
    ) -> None:
        party_plan = build_query_plan("open,crowd,dancer,footage")
        calm_plan = build_query_plan("yoga,nature")

        self.assertFalse(
            candidate_matches_required_content(
                ProviderCandidate(
                    provider_id=PIXABAY_PROVIDER_ID,
                    external_id="mountain",
                    title=(
                        "Pixabay grindelwald, switzerland, nature, mountains, "
                        "alps, landscape, drone, 4k, footage"
                    ),
                    url="https://pixabay.com/videos/id-318885/",
                    raw={
                        "tags": (
                            "grindelwald, switzerland, nature, mountains, "
                            "tourism, snow, winter"
                        )
                    },
                ),
                party_plan.style,
            )
        )
        self.assertFalse(
            candidate_matches_required_content(
                ProviderCandidate(
                    provider_id="pexels",
                    external_id="guitar",
                    title="Pexels 10968784 by Dmitry Marchenkov",
                    url=(
                        "https://www.pexels.com/video/"
                        "man-playing-acoustic-guitar-10968784/"
                    ),
                    raw={
                        "provider_page": (
                            "https://www.pexels.com/video/"
                            "man-playing-acoustic-guitar-10968784/"
                        )
                    },
                ),
                party_plan.style,
            )
        )
        self.assertTrue(
            candidate_matches_required_content(
                ProviderCandidate(
                    provider_id=PIXABAY_PROVIDER_ID,
                    external_id="dance",
                    title="Pixabay people dancing party nightclub crowd",
                    url="https://pixabay.com/videos/id-218780/",
                    raw={"tags": "party, club, disco, people dancing"},
                ),
                party_plan.style,
            )
        )
        self.assertTrue(
            candidate_matches_required_content(
                ProviderCandidate(
                    provider_id=PIXABAY_PROVIDER_ID,
                    external_id="calm-mountain",
                    title="Pixabay mountain lake nature footage",
                    url="https://pixabay.com/videos/id-1/",
                    raw={"tags": "mountain, lake, nature"},
                ),
                calm_plan.style,
            )
        )

    def test_stock_robot_and_ai_generated_candidates_are_excluded(self) -> None:
        plan = build_query_plan("open,crowd,dancer,footage")

        self.assertTrue(
            candidate_is_excluded_by_keywords(
                ProviderCandidate(
                    provider_id="pexels",
                    external_id="robots",
                    title="Pexels futuristic city with robots dancing at night",
                    url=(
                        "https://www.pexels.com/video/"
                        "futuristic-city-with-robots-dancing-at-night-29724117/"
                    ),
                    raw={"provider_page": "futuristic city robots dancing"},
                ),
                plan.negative_keywords,
            )
        )

    def test_real_deep_page_false_positives_are_excluded(self) -> None:
        plan = build_query_plan("real,dancer,footage,crowd,night,retro,disco")
        candidates = (
            ProviderCandidate(
                provider_id="pexels",
                external_id="ai25-dancer",
                title="Pexels a woman dancing by AI25.Studio Studio",
                url="https://www.pexels.com/video/a-woman-dancing-1/",
            ),
            ProviderCandidate(
                provider_id=PIXABAY_PROVIDER_ID,
                external_id="green-screen-party",
                title=(
                    "Pixabay men, people, green screen, party, dance, "
                    "celebration"
                ),
                url="https://pixabay.com/videos/id-2/",
            ),
            ProviderCandidate(
                provider_id="pexels",
                external_id="bed-dancer",
                title="Pexels young woman listening to music and dancing on bed",
                url="https://www.pexels.com/video/woman-dancing-on-bed-3/",
            ),
        )

        for candidate in candidates:
            with self.subTest(candidate=candidate.external_id):
                self.assertTrue(
                    candidate_is_excluded_by_keywords(
                        candidate,
                        plan.negative_keywords,
                        plan.style,
                    )
                )

    def test_themed_party_stock_requires_matching_event_style(self) -> None:
        plan = build_query_plan("techno,crowd,dancer,rave,footage")
        halloween_style = f"{plan.style}|halloween techno crowd dancer footage"
        candidate = ProviderCandidate(
            provider_id="pexels",
            external_id="costumed-dancers",
            title="Pexels 34630354 by Pimon Kumsri",
            url=(
                "https://www.pexels.com/video/"
                "energetic-halloween-club-party-with-costumed-dancers-"
                "34630354/"
            ),
            raw={
                "provider_page": (
                    "https://www.pexels.com/video/"
                    "energetic-halloween-club-party-with-costumed-dancers-"
                    "34630354/"
                )
            },
        )

        self.assertTrue(candidate_matches_required_content(candidate, plan.style))
        self.assertTrue(
            candidate_is_excluded_by_keywords(
                candidate,
                plan.negative_keywords,
                plan.style,
            )
        )
        self.assertFalse(
            candidate_is_excluded_by_keywords(
                candidate,
                plan.negative_keywords,
                halloween_style,
            )
        )

    def test_yacht_and_traditional_dance_stock_are_excluded(self) -> None:
        plan = build_query_plan("techno,crowd,dancer,rave,footage")
        candidates = (
            ProviderCandidate(
                provider_id="pexels",
                external_id="yacht-dancers",
                title="Pexels friends dancing at the top of the yacht",
                url=(
                    "https://www.pexels.com/video/"
                    "friends-dancing-at-the-top-of-the-yacht-7885164/"
                ),
            ),
            ProviderCandidate(
                provider_id="pexels",
                external_id="traditional-dancers",
                title="Pexels peruvian dancers in traditional costumes",
                url=(
                    "https://www.pexels.com/video/"
                    "peruvian-dancers-in-traditional-costumes-36131698/"
                ),
            ),
        )

        for candidate in candidates:
            with self.subTest(title=candidate.title):
                self.assertTrue(
                    candidate_is_excluded_by_keywords(
                        candidate,
                        plan.negative_keywords,
                        plan.style,
                    )
                )

    def test_event_audience_stock_slugs_pass_required_content(self) -> None:
        plan = build_query_plan("techno,crowd,dancer,rave,footage")
        candidates = (
            ProviderCandidate(
                provider_id="pexels",
                external_id="dj-audience",
                title="Pexels 7722987 by Alena Darmel",
                url=(
                    "https://www.pexels.com/video/"
                    "dj-on-stage-playing-for-audience-7722987/"
                ),
                raw={
                    "provider_page": (
                        "https://www.pexels.com/video/"
                        "dj-on-stage-playing-for-audience-7722987/"
                    )
                },
            ),
            ProviderCandidate(
                provider_id="pexels",
                external_id="live-performance",
                title="Pexels 9481008 by K",
                url=(
                    "https://www.pexels.com/video/"
                    "people-watching-a-live-performance-9481008/"
                ),
                raw={
                    "provider_page": (
                        "https://www.pexels.com/video/"
                        "people-watching-a-live-performance-9481008/"
                    )
                },
            ),
        )

        for candidate in candidates:
            with self.subTest(candidate=candidate.external_id):
                self.assertTrue(
                    candidate_matches_required_content(candidate, plan.style)
                )
                self.assertFalse(
                    candidate_is_excluded_by_keywords(
                        candidate,
                        plan.negative_keywords,
                        plan.style,
                    )
                )

    def test_stock_wildlife_respects_planned_context(self) -> None:
        party_plan = build_query_plan("open,crowd,dancer,footage")
        nature_plan = build_query_plan("nature")
        candidate = ProviderCandidate(
            provider_id=PIXABAY_PROVIDER_ID,
            external_id="leopard",
            title="Pixabay leopard wildlife nature footage",
            url="https://pixabay.com/videos/id-4/",
            raw={"tags": "leopard, wildlife, nature"},
        )

        self.assertTrue(
            candidate_is_excluded_by_keywords(
                candidate,
                party_plan.negative_keywords,
                party_plan.style,
            )
        )
        self.assertFalse(
            candidate_is_excluded_by_keywords(
                candidate,
                nature_plan.negative_keywords,
                nature_plan.style,
            )
        )

    def test_pixabay_leopard_metadata_is_rejected_for_party_sets(self) -> None:
        plan = build_query_plan("techno,crowd,dancer,rave,footage")
        candidate = ProviderCandidate(
            provider_id=PIXABAY_PROVIDER_ID,
            external_id="pixabay-leopard-metadata",
            title=(
                "Pixabay leopard, mammal, carnivorous, feline, footage, "
                "zoo, animal, wild life, nature, outdoors, wild, park, "
                "travel, tourism"
            ),
            url="https://pixabay.com/videos/id-999/",
            raw={
                "tags": (
                    "leopard, mammal, carnivorous, feline, footage, zoo, "
                    "animal, wild life, nature, outdoors, wild, park, "
                    "travel, tourism"
                )
            },
        )

        self.assertTrue(
            candidate_is_excluded_by_keywords(
                candidate,
                plan.negative_keywords,
                plan.style,
            )
        )
        self.assertFalse(
            candidate_matches_required_content(candidate, plan.style)
        )

    def test_light_only_stock_clip_is_rejected_for_party_sets(self) -> None:
        plan = build_query_plan("techno,crowd,dancer,rave,footage")
        candidate = ProviderCandidate(
            provider_id="pexels",
            external_id="laser-grid",
            title="Pexels club laser lights moving head lighting demo",
            url="https://www.pexels.com/video/club-laser-grid-123/",
            raw={"provider_page": "club laser grid moving head lighting demo"},
        )

        self.assertTrue(
            candidate_is_excluded_by_keywords(
                candidate,
                plan.negative_keywords,
                plan.style,
            )
        )

    def test_party_lighting_with_people_stays_allowed(self) -> None:
        plan = build_query_plan("techno,crowd,dancer,rave,footage")
        candidate = ProviderCandidate(
            provider_id="pexels",
            external_id="people-club-lights",
            title="Pexels people dancing under club lights",
            url=(
                "https://www.pexels.com/video/"
                "people-dancing-under-club-lights-123/"
            ),
            raw={
                "provider_page": (
                    "people dancing under club lights at a nightclub party"
                )
            },
        )

        self.assertTrue(candidate_matches_required_content(candidate, plan.style))
        self.assertFalse(
            candidate_is_excluded_by_keywords(
                candidate,
                plan.negative_keywords,
                plan.style,
            )
        )

    def test_dance_competition_stock_clip_is_rejected(self) -> None:
        plan = build_query_plan("hip hop,crowd,dancer,footage")
        candidate = ProviderCandidate(
            provider_id="pexels",
            external_id="dance-championship",
            title="Pexels hip hop dance championship final stage performance",
            url=(
                "https://www.pexels.com/video/"
                "hip-hop-dance-championship-final-stage-performance-123/"
            ),
            raw={"provider_page": "hip hop dance championship finals"},
        )

        self.assertTrue(
            candidate_is_excluded_by_keywords(
                candidate,
                plan.negative_keywords,
                plan.style,
            )
        )

    def test_watermarked_stock_preview_is_rejected(self) -> None:
        plan = build_query_plan("techno,crowd,dancer,rave,footage")
        candidate = ProviderCandidate(
            provider_id=PIXABAY_PROVIDER_ID,
            external_id="watermark-preview",
            title="Pixabay crowd dancing stock preview watermark",
            url="https://pixabay.com/videos/id-9999/",
            raw={"tags": "crowd, dancing, stock preview, watermark"},
        )

        self.assertTrue(
            candidate_is_excluded_by_keywords(
                candidate,
                plan.negative_keywords,
                plan.style,
            )
        )


if __name__ == "__main__":
    unittest.main()
