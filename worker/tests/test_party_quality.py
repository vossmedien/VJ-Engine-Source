from __future__ import annotations

import json
import unittest

from vj_engine.party_quality import (
    asset_party_quality_decision,
    candidate_party_quality_decision,
)
from vj_engine.providers import ProviderCandidate


class PartyQualityTests(unittest.TestCase):
    def test_rejects_youtube_music_utility_and_static_visual_titles(self) -> None:
        bad_titles = (
            "Best transition known to man (DJ Jazzy Jeff)",
            "Risako Industrial Dance Video vol .15",
            "Dancing Floor Light by Eagle's Eye Lighting GI008.wmv",
            "WHO IS READY? | Warehouse District Techno",
            "90s Ecstasy Clubland (Move on Baby)",
            "Dark Underground Techno | Progressive Dance Floor Tune - SOAKED",
            "Freestyle Dance Moments but they get increasingly more hype",
            "Hip Hop Dance Class Beginner Tutorial",
            "Beginner Choreography Hip Hop Dance School Showcase",
            "How to make a techno visualizer tutorial",
            "A Cinematic Party Aftermovie + Editing Breakdown (Sony A7S3)",
            "First Follower: Leadership Lessons from Dancing Guy",
            "Urban Dance Crew Official Performance Video",
            "Urban Crew Official Dance Video Stage Performance",
            "Popping Battle World Championship Final 2024",
            "Open Dance Audition Talent Show Final",
            "World of Dance Championship Final 2024",
            "Adult Ballroom Dance Competition Finals",
            "Zumba Dance Routine in Studio",
            "Club Lighting Visual Loop 4K No Copyright",
            "Moving Head Stage Lights Lighting Demo 4K",
            "Downtown Nightlife Walk POV 4K",
            "DJ Artwork Album Cover Visualizer",
            "Club Crowd Stock Preview Watermark Download",
            "Michael Myers interrupted by Cat Woman at the airport. Shocked crowd!",
            "Legendary T-34 Tank In Action During Live Fire",
            "Inside Your Love (Swales' In Detroit Edit)",
            "DANCING QUEEN (ABBA)",
            "One Static Image With Techno Track",
            "Jurassic World Dominion x NBC Olympics Spot",
            "Bon Jovi fan breaks out dancing at a Celtics game",
            "Real Madrid players dancing",
            "FC Barcelona players dancing after winning La Liga",
            "Soccer team dancing in locker room celebration",
            "NBA players dance after the game",
            "Mads Mikkelsen dancing in ANOTHER ROUND",
            "Leonardo DiCaprio Dancing to Michael Jackson",
            "5. Disco-John Travolta-Saturday Night Fever 1977",
            "Old Movie Stars Dance to Uptown Funk",
            "Happy | DJ Raphi Dance Party | Minions song",
            "Hanging bats filmed upside-down look like a Goth nightclub",
            "star dancing",
            "Rio de Janeiro's Christ the Redeemer dancing in Brazil",
            (
                "Shahrukh Khan Son Aryan Khan Caught Drunk At The Birthday "
                "Party And Can Not Walk Properly Video"
            ),
            (
                "Tito's Club in Goa is a must go Night Club | Free Entry "
                "for Ladies | Most Happening Night Party"
            ),
            "Muslim Style Techno Dance",
            "Tom Hiddleston Dancing to Rasputin",
            "ROOMS film, audience feedback, experimental dance music festival",
        )

        for index, title in enumerate(bad_titles):
            with self.subTest(title=title):
                decision = candidate_party_quality_decision(
                    ProviderCandidate(
                        provider_id="youtube",
                        external_id=f"bad-{index}",
                        title=title,
                        url=f"https://www.youtube.com/watch?v=bad{index:08d}",
                    )
                )
                self.assertFalse(decision.accepted)

    def test_rejects_timecoded_archive_channel_without_blocking_archive_topics(
        self,
    ) -> None:
        timecoded_archive = candidate_party_quality_decision(
            ProviderCandidate(
                provider_id="youtube",
                external_id="kinolibrary-archive",
                title=(
                    "1970s London Reggae Dance Hall Young People Dancing "
                    "Black British Archive 16mm"
                ),
                url="https://www.youtube.com/watch?v=archive00001",
                channel="Kinolibrary",
            )
        )
        clean_archive = candidate_party_quality_decision(
            ProviderCandidate(
                provider_id="youtube",
                external_id="clean-archive",
                title="Authentic 1980s nightclub crowd archive footage",
                url="https://www.youtube.com/watch?v=archive00002",
                channel="Local History Project",
            )
        )

        self.assertFalse(timecoded_archive.accepted)
        self.assertTrue(clean_archive.accepted)

    def test_accepts_real_party_signals_and_exempts_stock_providers(self) -> None:
        good_youtube = candidate_party_quality_decision(
            ProviderCandidate(
                provider_id="youtube",
                external_id="good-party-1",
                title="Monochrome private party crowd dancing footage",
                url="https://www.youtube.com/watch?v=goodparty1",
            )
        )
        stock = candidate_party_quality_decision(
            ProviderCandidate(
                provider_id="pexels",
                external_id="stock-1",
                title="Royalty free stock footage crowd dancing",
                url="https://pexels.example/video",
            )
        )

        self.assertTrue(good_youtube.accepted)
        self.assertTrue(stock.accepted)

    def test_needs_review_is_diagnostic_without_a_concrete_blocking_tag(self) -> None:
        row = {
            "height": 1080,
            "metadata_json": json.dumps(
                {
                    "provider": {
                        "id": "youtube",
                        "metadata": {
                            "external_id": "review-party-1",
                            "title": "Crowd hands up at massive dance music festival",
                            "webpage_url": (
                                "https://www.youtube.com/watch?v=reviewparty1"
                            ),
                        },
                    }
                }
            ),
            "motion": 0.12,
            "provider_id": "youtube",
            "quality_score": 0.82,
            "title": "Crowd hands up at massive dance music festival",
            "width": 1920,
        }

        diagnostic = asset_party_quality_decision(row, ("needs-review",))
        blocked = asset_party_quality_decision(
            row,
            ("needs-review", "static"),
        )

        self.assertTrue(diagnostic.accepted)
        self.assertFalse(blocked.accepted)
        self.assertEqual(blocked.reason, "blocking tag: static")

    def test_accepts_hd_youtube_party_footage_but_not_sd(self) -> None:
        base = {
            "metadata_json": json.dumps(
                {
                    "provider": {
                        "id": "youtube",
                        "metadata": {
                            "external_id": "hd-party-1",
                            "title": "Private nightclub crowd dancing footage",
                            "webpage_url": (
                                "https://www.youtube.com/watch?v=hdparty0001"
                            ),
                        },
                    }
                }
            ),
            "motion": 0.15,
            "provider_id": "youtube",
            "quality_score": 0.84,
            "title": "Private nightclub crowd dancing footage",
        }

        self.assertTrue(
            asset_party_quality_decision(
                {**base, "width": 1280, "height": 720},
            ).accepted
        )
        self.assertFalse(
            asset_party_quality_decision(
                {**base, "width": 640, "height": 480},
            ).accepted
        )

    def test_rejects_low_value_stock_candidates(self) -> None:
        bad_candidates = (
            ProviderCandidate(
                provider_id="pixabay",
                external_id="football-party",
                title=(
                    "Pixabay celebration, dancing, football, soccer, "
                    "super eagles, sport, motorbike, people"
                ),
                url="https://pixabay.com/videos/id-1/",
                raw={"tags": "football, soccer, sport, party"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="disco-ball",
                title="Pixabay disco ball, disco, club, party, music",
                url="https://pixabay.com/videos/id-2/",
                raw={"tags": "disco ball, club, party, music"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="leopard",
                title=(
                    "Pixabay leopard, mammal, carnivorous, feline, footage, "
                    "zoo, animal, wild life, nature, travel, tourism"
                ),
                url="https://pixabay.com/videos/id-3/",
                raw={"tags": "leopard, mammal, wildlife, zoo, nature"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="turntable",
                title=(
                    "Pixabay turntable, music, record player, sound, disco, "
                    "vinyl, vintage, dancing dance, party"
                ),
                url="https://pixabay.com/videos/id-5/",
                raw={"tags": "turntable, record player, disco, party"},
            ),
            ProviderCandidate(
                provider_id="pexels",
                external_id="christian-concert",
                title="Pexels 37639455 by Mariano Quintero",
                url=(
                    "https://www.pexels.com/video/"
                    "vibrant-christian-concert-with-enthusiastic-audience-37639455/"
                ),
                raw={
                    "provider_page": (
                        "https://www.pexels.com/video/"
                        "vibrant-christian-concert-with-enthusiastic-audience/"
                    )
                },
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="vj-loop",
                title="Pixabay vj, loop, infinity, tunnel, nightclub, rave",
                url="https://pixabay.com/videos/id-6/",
                raw={"tags": "vj, loop, infinity, tunnel, nightclub, rave"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="dj-tech",
                title=(
                    "Pixabay dj, music, technology, rave, party, festival, "
                    "producer, talent, cylus"
                ),
                url="https://pixabay.com/videos/id-7/",
                raw={"tags": "dj, music, technology, producer, talent"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="skeleton-dj",
                title=(
                    "Pixabay skeleton, skull, dj, disco, club, disc jockey, "
                    "music, dance"
                ),
                url="https://pixabay.com/videos/id-154610/",
                raw={"tags": "skeleton, skull, dj, disco, disc jockey"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="stormtrooper-dance",
                title=(
                    "Pixabay stormtrooper, dance, party, electronics, "
                    "character, science fiction, movie, disco"
                ),
                url="https://pixabay.com/videos/id-154611/",
                raw={"tags": "stormtrooper, science fiction, movie, dance"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="birthday-cake",
                title="Pixabay cake, candles, birthday, celebration, party, greenscreen",
                url="https://pixabay.com/videos/id-8/",
                raw={"tags": "cake, candles, birthday, celebration, party"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="cocktails",
                title="Pixabay cocktails, bar, drinks, alcohol, cocktail party",
                url="https://pixabay.com/videos/id-9/",
                raw={"tags": "cocktails, bar, drinks, restaurant, party"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="bbq",
                title="Pixabay bbq, grilling, food, barbecue party",
                url="https://pixabay.com/videos/id-10/",
                raw={"tags": "bbq, grilling, food, meat, party"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="political-flag",
                title="Pixabay flag, pakistan, pmln, muslim, political party flag",
                url="https://pixabay.com/videos/id-11/",
                raw={"tags": "flag, pakistan, pmln, muslim, political party flag"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="abstract-trance",
                title=(
                    "Pixabay trance, party, celebration, club, techno, disco, "
                    "psychedelic, colorful"
                ),
                url="https://pixabay.com/videos/id-12/",
                raw={
                    "tags": (
                        "trance, party, celebration, club, techno, disco, "
                        "psychedelic, colorful"
                    )
                },
            ),
            ProviderCandidate(
                provider_id="pexels",
                external_id="field-dancer",
                title="Pexels person dancing in the field",
                url="https://www.pexels.com/video/person-dancing-field/",
                raw={
                    "provider_page": (
                        "https://www.pexels.com/video/"
                        "a-person-dancing-in-the-field-4609547/"
                    ),
                    "tags": "person, dancing, field, outdoors",
                },
            ),
            ProviderCandidate(
                provider_id="pexels",
                external_id="ballet-studio",
                title="Pexels ballet dancer rehearsal in dance studio",
                url="https://www.pexels.com/video/ballet-dancer-1/",
                raw={"tags": "ballet, dancer, rehearsal, dance studio, people"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="leprechaun-dance",
                title=(
                    "Pixabay man, leprechaun, irish, shamrock, holiday, "
                    "fantasy, dance, dancing, celebration"
                ),
                url="https://pixabay.com/videos/id-14/",
                raw={"tags": "leprechaun, irish, shamrock, fantasy, dancing"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="salsa-class",
                title="Pixabay salsa ballroom dance lesson people",
                url="https://pixabay.com/videos/id-13/",
                raw={"tags": "salsa, ballroom, dance class, people"},
            ),
            ProviderCandidate(
                provider_id="pexels",
                external_id="yacht-dancers",
                title=(
                    "Pexels friends dancing at the top of the yacht "
                    "by Kampus Production"
                ),
                url=(
                    "https://www.pexels.com/video/"
                    "friends-dancing-at-the-top-of-the-yacht-7885164/"
                ),
                raw={"provider_page": "friends dancing at the top of the yacht"},
            ),
            ProviderCandidate(
                provider_id="pexels",
                external_id="traditional-dancers",
                title=(
                    "Pexels peruvian dancers in traditional costumes "
                    "by Ernesto Rosas"
                ),
                url=(
                    "https://www.pexels.com/video/"
                    "peruvian-dancers-in-traditional-costumes-36131698/"
                ),
                raw={"provider_page": "peruvian dancers in traditional costumes"},
            ),
            ProviderCandidate(
                provider_id="pixabay",
                external_id="sunset-bachata",
                title=(
                    "Pixabay sunset, dancing, dance, bachata, evening, romance"
                ),
                url="https://pixabay.com/videos/id-9998/",
                raw={"tags": "sunset, dancing, bachata, evening, romance"},
            ),
            ProviderCandidate(
                provider_id="pexels",
                external_id="singer-mic",
                title="Pexels singer with microphone on stage",
                url="https://www.pexels.com/video/singer-microphone-1/",
                raw={"tags": "singer, microphone, stage, person, music"},
            ),
        )

        for candidate in bad_candidates:
            with self.subTest(title=candidate.title):
                decision = candidate_party_quality_decision(candidate)
                self.assertFalse(decision.accepted)

    def test_open_nature_context_allows_nature_stock_candidates(self) -> None:
        decision = candidate_party_quality_decision(
            ProviderCandidate(
                provider_id="pixabay",
                external_id="nature-leopard",
                title="Pixabay leopard wildlife nature footage",
                url="https://pixabay.com/videos/id-4/",
                raw={"tags": "leopard, wildlife, nature"},
            ),
            planned_style="nature",
        )

        self.assertTrue(decision.accepted)

    def test_accepts_real_party_stock_slugs_with_people_signals(self) -> None:
        good_candidates = (
            ProviderCandidate(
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
                        "energetic-halloween-club-party-with-costumed-"
                        "dancers-34630354/"
                    )
                },
            ),
            ProviderCandidate(
                provider_id="pexels",
                external_id="nightclub-dj",
                title="Pexels 9004619 by Yan Krukau",
                url=(
                    "https://www.pexels.com/video/"
                    "a-disc-jockey-performing-at-the-nightclub-9004619/"
                ),
                raw={
                    "provider_page": (
                        "https://www.pexels.com/video/"
                        "a-disc-jockey-performing-at-the-nightclub-9004619/"
                    )
                },
            ),
        )

        for candidate in good_candidates:
            with self.subTest(title=candidate.url):
                decision = candidate_party_quality_decision(candidate)
                self.assertTrue(decision.accepted)

    def test_still_rejects_object_only_dj_stock_without_crowd(self) -> None:
        decision = candidate_party_quality_decision(
            ProviderCandidate(
                provider_id="pexels",
                external_id="outdoor-dj",
                title="Pexels 37531318 by Vijay Krishnawat",
                url=(
                    "https://www.pexels.com/video/"
                    "energetic-dj-mixing-at-outdoor-party-37531318/"
                ),
                raw={
                    "provider_page": (
                        "https://www.pexels.com/video/"
                        "energetic-dj-mixing-at-outdoor-party-37531318/"
                    )
                },
            )
        )

        self.assertFalse(decision.accepted)

    def test_party_audit_rejects_low_motion_stock_assets(self) -> None:
        row = {
            "height": 1080,
            "metadata_json": json.dumps(
                {
                    "provider": {
                        "id": "pexels",
                        "metadata": {
                            "external_id": "slow-party-stock",
                            "tags": "people, dancing, party, crowd",
                        },
                    }
                }
            ),
            "motion": 0.052,
            "provider_id": "pexels",
            "quality_score": 0.72,
            "score": 0.72,
            "title": "Pexels people dancing party crowd",
            "width": 1920,
        }

        party_decision = candidate_party_quality_decision(
            ProviderCandidate(
                provider_id="pexels",
                external_id="slow-party-stock",
                title="Pexels people dancing party crowd",
                url="https://www.pexels.com/video/slow-party-stock/",
                raw={"tags": "people, dancing, party, crowd"},
            )
        )

        from vj_engine.party_quality import asset_party_quality_decision

        self.assertTrue(party_decision.accepted)
        self.assertFalse(asset_party_quality_decision(row).accepted)
        self.assertTrue(
            asset_party_quality_decision(row, planned_style="yoga").accepted
        )

    def test_rejects_track_releases_without_visual_context(self) -> None:
        bad_candidates = (
            ProviderCandidate(
                provider_id="youtube",
                external_id="topic-track",
                title="Artist Name - Drama",
                url="https://www.youtube.com/watch?v=topictrack",
                channel="Artist Name - Topic",
            ),
            ProviderCandidate(
                provider_id="youtube",
                external_id="vevo-track",
                title="Artist Name - Club Track ft. Singer",
                url="https://www.youtube.com/watch?v=vevotrack",
                channel="ArtistNameVEVO",
            ),
            ProviderCandidate(
                provider_id="youtube",
                external_id="mix-track",
                title="Producer - Warehouse Theme (Original Mix)",
                url="https://www.youtube.com/watch?v=mixtrack1",
            ),
            ProviderCandidate(
                provider_id="youtube",
                external_id="lyrics-track",
                title="Rapper - Drama with lyrics",
                url="https://www.youtube.com/watch?v=lyrictrack",
            ),
            ProviderCandidate(
                provider_id="youtube",
                external_id="low-value-channel",
                title="Hard techno warehouse rave energy",
                url="https://www.youtube.com/watch?v=lowvalue",
                channel="ShadowPulse Audio",
            ),
        )

        for candidate in bad_candidates:
            with self.subTest(title=candidate.title):
                decision = candidate_party_quality_decision(candidate)
                self.assertFalse(decision.accepted)

    def test_rejects_music_context_metadata_without_footage_signal(self) -> None:
        decision = candidate_party_quality_decision(
            ProviderCandidate(
                provider_id="youtube",
                external_id="metadata-track",
                title="Midnight Collision",
                url="https://www.youtube.com/watch?v=metatrack1",
                raw={
                    "description": (
                        "Peak time hard techno track, club mix, generated "
                        "audio channel release."
                    ),
                    "tags": ["hard techno", "club mix"],
                },
            )
        )

        self.assertFalse(decision.accepted)

    def test_keeps_real_dance_footage_with_music_words(self) -> None:
        good_candidates = (
            ProviderCandidate(
                provider_id="youtube",
                external_id="street-dance",
                title="Hip hop street dance freestyle crowd footage",
                url="https://www.youtube.com/watch?v=streetdance1",
            ),
            ProviderCandidate(
                provider_id="youtube",
                external_id="festival-party",
                title="Sasquatch music festival 2009 - Guy starts dance party",
                url="https://www.youtube.com/watch?v=festival1",
                channel="Festival Archive",
            ),
            ProviderCandidate(
                provider_id="youtube",
                external_id="song-footage-party",
                title="DANCING QUEEN (ABBA) crowd dancing footage",
                url="https://www.youtube.com/watch?v=songfootage1",
                channel="Club Archive",
            ),
        )

        for candidate in good_candidates:
            with self.subTest(title=candidate.title):
                decision = candidate_party_quality_decision(candidate)
                self.assertTrue(decision.accepted)

if __name__ == "__main__":
    unittest.main()
