from __future__ import annotations

import re

SEPARATOR_RE = re.compile(r"\s[-|]\s")
ARTIST_TRACK_RE = re.compile(r"^[\w .,'&]+ - [\w .,'&]+(?:\s|$)")
FEATURE_RE = re.compile(r"\b(?:feat|ft)\.?\b")
PARENTHETICAL_RE = re.compile(r"\(([^)]{2,48})\)")
MUSIC_RELEASE_DETAIL_RE = re.compile(
    r"\b(?:(?:original|extended|radio|club|dub|vocal|instrumental)\s+)?"
    r"(?:mix|edit|remix|version)\b"
)
MUSIC_ONLY_TERMS = (
    "album",
    "audio",
    "bpm",
    "dj",
    "edm",
    "hard techno",
    "house",
    "clubland",
    "mix",
    "nonstop",
    "official",
    "remastered",
    "remix",
    "single",
    "song",
    "techno",
    "track",
    "trance",
    "tune",
)
MUSIC_CONTEXT_WITHOUT_FOOTAGE_PHRASES = (
    "b2b",
    "club mix",
    "dance floor tune",
    "dark session",
    "dj set",
    "full set",
    "groovebox",
    "hard techno",
    "house mix",
    "live mix",
    "live set",
    "mega mix",
    "music show",
    "peak time",
    "progressive dance floor tune",
    "tech house",
    "techno mix",
)
STRONG_VISUAL_SIGNALS = (
    "@ club",
    "archive footage",
    "club 143",
    "club crowd",
    "club footage",
    "crowd",
    "crowd dancing",
    "cypher",
    "dance floor",
    "dance floor crowd",
    "dance floor footage",
    "dance party",
    "dancer",
    "dancing",
    "festival crowd",
    "footage",
    "freestyle",
    "hands up",
    "live action",
    "nightclub",
    "party",
    "people dancing",
    "private party",
    "rave footage",
    "street dance",
    "street performance",
    "sweaty crowd",
    "warehouse rave",
)
MUSIC_RELEASE_VISUAL_SIGNALS = (
    "@ club",
    "archive footage",
    "club 143",
    "club crowd",
    "club footage",
    "crowd",
    "crowd dancing",
    "cypher",
    "dance floor",
    "dance floor crowd",
    "dance floor footage",
    "dance party",
    "festival crowd",
    "footage",
    "hands up",
    "live action",
    "nightclub",
    "people dancing",
    "private party",
    "rave footage",
    "street dance",
    "street performance",
    "sweaty crowd",
    "warehouse rave",
)


def youtube_music_title_rejection_reason(
    title: str,
    channel: str,
    haystack: str,
) -> str | None:
    title_has_visual_signal = has_music_release_visual_signal(title)
    haystack_has_visual_signal = has_music_release_visual_signal(haystack)

    if looks_like_parenthetical_song_title(title) and not title_has_visual_signal:
        return "song-title parenthetical artist without scene signal"

    if looks_like_music_only_title(title) and not title_has_visual_signal:
        return "music-only title without visual signal"

    if looks_like_track_release(title, channel) and not title_has_visual_signal:
        return "track release without visual signal"

    if has_music_context_without_footage(haystack) and not haystack_has_visual_signal:
        return "music context without footage signal"

    return None


def looks_like_music_only_title(title: str) -> bool:
    if not title:
        return False

    has_separator = bool(
        SEPARATOR_RE.search(title) or "(" in title or "[" in title
    )
    has_music_term = any(term in title for term in MUSIC_ONLY_TERMS)
    shouting_release = title.isupper() and ("|" in title or "-" in title)
    return (has_separator and has_music_term) or shouting_release


def looks_like_track_release(title: str, channel: str) -> bool:
    if not title:
        return False

    if " - topic" in channel or "vevo" in channel:
        return True

    if FEATURE_RE.search(title) or MUSIC_RELEASE_DETAIL_RE.search(title):
        return True

    return bool(ARTIST_TRACK_RE.search(title)) and not any(
        signal in title
        for signal in (
            "dance party",
            "festival",
            "footage",
            "freestyle",
            "street dance",
        )
    )


def looks_like_parenthetical_song_title(title: str) -> bool:
    if not title:
        return False

    credits = [
        match.group(1).strip() for match in PARENTHETICAL_RE.finditer(title)
    ]
    if not any(looks_like_artist_credit(credit) for credit in credits):
        return False

    outside = PARENTHETICAL_RE.sub("", title).strip()
    return 1 <= len(outside.split()) <= 6 and not has_music_release_visual_signal(
        outside
    )


def looks_like_artist_credit(value: str) -> bool:
    credit = value.strip().lower()

    if not credit or has_music_release_visual_signal(credit):
        return False

    if any(
        term in credit for term in ("footage", "crowd", "dance floor", "party")
    ):
        return False

    return len(credit.split()) <= 4 and bool(
        re.fullmatch(r"[a-z0-9&.' ]+", credit)
    )


def has_visual_signal(text: str) -> bool:
    return bool(visual_signals(text))


def has_music_release_visual_signal(text: str) -> bool:
    return any(phrase in text for phrase in MUSIC_RELEASE_VISUAL_SIGNALS)


def visual_signals(text: str) -> tuple[str, ...]:
    return tuple(phrase for phrase in STRONG_VISUAL_SIGNALS if phrase in text)


def has_music_context_without_footage(text: str) -> bool:
    return any(phrase in text for phrase in MUSIC_CONTEXT_WITHOUT_FOOTAGE_PHRASES)
