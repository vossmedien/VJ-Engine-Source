from __future__ import annotations

import re

from .database import (
    LOCAL_PROVIDER_ID,
    PEXELS_PROVIDER_ID,
    PIXABAY_PROVIDER_ID,
)
from .party_quality import candidate_fails_party_quality
from .providers import ProviderCandidate
from .query_planner import (
    candidate_has_negative_keyword,
    candidate_search_haystack,
)


STOCK_PROVIDER_IDS = {PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID}
STOCK_PROVIDER_NEGATIVE_EXEMPTIONS = {
    "adobe stock",
    "artgrid",
    "envato",
    "free 4k stock",
    "free hd stock",
    "free stock",
    "getty images",
    "istock",
    "motion array",
    "pexels",
    "pixabay",
    "pond5",
    "royalty free",
    "shutterstock",
    "stock footage",
    "stock video",
    "storyblocks",
    "videvo",
}
REQUIRED_PARTY_CONTENT_TERMS = (
    " @ club",
    "audience",
    "club 143",
    "club crowd",
    "club footage",
    "clubgoers",
    "crowd dancing",
    "cypher",
    "dance floor",
    "dance party",
    "dancer",
    "dancers",
    "dj on stage",
    "disc-jockey",
    "dancing",
    "disc jockey",
    "festival crowd",
    "for audience",
    "hands up",
    "hip hop dance",
    "live performance",
    "nightclub",
    "party",
    "partygoers",
    "people dancing",
    "private party",
    "rave",
    "street dance",
    "street performance",
    "sweaty crowd",
    "watching a live performance",
    "warehouse crowd",
    "warehouse rave",
    "with the crowd",
)
CALM_DISCOVERY_PROFILES = {"ambient", "dinner", "nature", "yoga"}
STRICT_DANCE_EVENT_TERMS = (
    "audition",
    "championship",
    "competition",
    "contest",
    "dance school",
    "final battle",
    "finals",
    "recital",
    "showcase",
    "stage performance",
    "talent show",
    "world championship",
    "world of dance",
    "zumba",
)
STRICT_HUMAN_MOTION_TERMS = (
    "audience",
    "clubgoers",
    "crowd",
    "dancer",
    "dancers",
    "dancing",
    "friends",
    "human",
    "man",
    "men",
    "partygoers",
    "people",
    "person",
    "woman",
    "women",
)
STRICT_LIGHT_ONLY_TERMS = (
    "club lights",
    "floor light",
    "laser grid",
    "light show",
    "lighting demo",
    "moving head",
    "stage lighting",
    "strobe lights",
    "visual loop",
    "vj loop",
)
STRICT_PREVIEW_TERMS = (
    "sample watermark",
    "stock preview",
    "video preview",
    "watermark",
    "watermarked",
)


def candidate_is_excluded_by_keywords(
    candidate: ProviderCandidate,
    negative_keywords: tuple[str, ...],
    planned_style: str = "",
) -> bool:
    return candidate_has_negative_keyword(
        candidate,
        provider_negative_keywords(candidate.provider_id, negative_keywords),
    ) or candidate_fails_party_quality(
        candidate,
        planned_style,
    ) or candidate_fails_strict_party_noise(candidate, planned_style)


def candidate_fails_strict_party_noise(
    candidate: ProviderCandidate,
    planned_style: str = "",
) -> bool:
    if (
        candidate.provider_id == LOCAL_PROVIDER_ID
        or planned_style_allows_open_context(planned_style)
    ):
        return False

    haystack = candidate_search_haystack(candidate)
    slug_haystack = re.sub(r"[-_/]+", " ", haystack)

    if any_phrase_matches(haystack, slug_haystack, STRICT_PREVIEW_TERMS):
        return True

    if any_phrase_matches(haystack, slug_haystack, STRICT_DANCE_EVENT_TERMS):
        return True

    light_only = any_phrase_matches(
        haystack,
        slug_haystack,
        STRICT_LIGHT_ONLY_TERMS,
    )
    has_human_motion = any_phrase_matches(
        haystack,
        slug_haystack,
        STRICT_HUMAN_MOTION_TERMS,
    )

    return light_only and not has_human_motion


def candidate_matches_required_content(
    candidate: ProviderCandidate,
    planned_style: str,
) -> bool:
    if candidate.provider_id == LOCAL_PROVIDER_ID:
        return True

    if planned_style_allows_open_context(planned_style):
        return True

    haystack = candidate_search_haystack(candidate)
    slug_normalized_haystack = re.sub(r"[-_/]+", " ", haystack)

    return any(
        phrase_matches(haystack, term)
        or phrase_matches(slug_normalized_haystack, term)
        for term in REQUIRED_PARTY_CONTENT_TERMS
    )


def planned_style_allows_open_context(planned_style: str) -> bool:
    profile_style = planned_style.split("|", 1)[0]
    profile_names = {
        profile.strip()
        for profile in profile_style.lower().split("+")
        if profile.strip()
    }

    return bool(profile_names and profile_names.issubset(CALM_DISCOVERY_PROFILES))


def phrase_matches(text: str, phrase: str) -> bool:
    if " " in phrase:
        return phrase in text

    return re.search(rf"\b{re.escape(phrase)}\b", text) is not None


def any_phrase_matches(
    haystack: str,
    slug_haystack: str,
    phrases: tuple[str, ...],
) -> bool:
    return any(
        phrase_matches(haystack, phrase)
        or phrase_matches(slug_haystack, phrase)
        for phrase in phrases
    )


def provider_negative_keywords(
    provider_id: str,
    negative_keywords: tuple[str, ...],
) -> tuple[str, ...]:
    if provider_id not in STOCK_PROVIDER_IDS:
        return negative_keywords

    return tuple(
        keyword
        for keyword in negative_keywords
        if keyword.lower() not in STOCK_PROVIDER_NEGATIVE_EXEMPTIONS
    )
