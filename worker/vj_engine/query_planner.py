from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .providers.base import ProviderCandidate


DEFAULT_NEGATIVE_KEYWORDS = (
    "tutorial",
    "reaction",
    "podcast",
    "contentbible",
    "ladbible",
    "ai generated",
    "cartoon",
    "lyrics",
    "explained",
    "behind the scenes",
    "making of",
    "official audio",
    "official video",
    "official music video",
    "lyric video",
    "music video",
    "video song",
    "full video song",
    "choreography",
    "animated background",
    "background loop",
    "ballroom",
    "ballet",
    "dance class",
    "dance battle",
    "dance challenge",
    "dance competition",
    "dance contest",
    "dance cover",
    "dance crew",
    "dance final",
    "dance finals",
    "dance performance",
    "dance practice",
    "dance recital",
    "dance routine",
    "dance showcase",
    "dance studio",
    "dance tutorial",
    "dance workshop",
    "dance moments",
    "how i",
    "how to",
    "record perfect audio",
    "red bull bc one",
    "industrial dance video",
    "interview",
    "dj set",
    "full set",
    "live set",
    "live mix",
    "techno mix",
    "party mix",
    "full album",
    "full video",
    "world final",
    "official live registration",
    "live registration",
    "news",
    "meme",
    "prank",
    "trolled the crowd",
    "troll the crowd",
    "trolling the crowd",
    "interrupted by",
    "shocked crowd",
    "compilation fails",
    "movie clip",
    "movie compilation",
    "movie scene",
    "movie spot",
    "live wallpaper",
    "dancing in the movies",
    "trailer",
    "fanmade trailer",
    "live action trailer",
    "tv spot",
    "olympics spot",
    "jurassic world",
    "football",
    "soccer",
    "super eagles",
    "motorbike",
    "sports",
    "strictly come dancing",
    "talent show",
    "bbc",
    "boiler room",
    "teen",
    "youth",
    "children",
    "child",
    "kids",
    "goal",
    "playstation",
    "clash royale",
    "winx club",
    "robot",
    "robots",
    "rotary club",
    "airport",
    "weapon",
    "blood",
    "fight",
    "live fire",
    "military",
    "tank in action",
    "crowd control",
    "concert crowd",
    "gets thrown",
    "gig log",
    "injury",
    "mosh pit",
    "security fight",
    "security guard",
    "thrown into crowd",
    "out of place",
    "adobe stock",
    "after dark",
    "audio spectrum",
    "artgrid",
    "background video",
    "best memories",
    "hype moments",
    "hypest moments",
    "cinematic film",
    "copyright free video",
    "copyright-free video",
    "cover art",
    "dance video vol",
    "dance floor tune",
    "dj mix",
    "envato",
    "equalizer",
    "flashmob",
    "flash mob",
    "free 4k stock",
    "free hd stock",
    "free stock",
    "getty images",
    "istock",
    "low light cinematic",
    "motion array",
    "nightlife walk",
    "night life",
    "pov walk",
    "promo video",
    "progressive dance floor tune",
    "large group dance",
    "pub",
    "pexels",
    "pixabay",
    "pond5",
    "royalty free",
    "screensaver",
    "shutterstock",
    "static background",
    "studio sessions",
    "official live performance",
    "official performance",
    "flashing disco lights",
    "flashing lights",
    "light for dance floors",
    "lighting control",
    "lighting demo",
    "looping background",
    "madrix",
    "motion background",
    "moving head",
    "sample watermark",
    "stage lighting",
    "strobe warning",
    "still image",
    "stock preview",
    "stock footage",
    "stock video",
    "storyblocks",
    "walking tour",
    "wedding",
    "visualizer",
    "videvo",
    "vj loop",
    "wallpaper",
    "visual loop",
    "flash warning",
    "free entry for ladies",
    "laser grid",
    "groovebox",
    "most happening night party",
    "muslim style techno dance",
    "must go night club",
    "tom hiddleston dancing",
    "watermarked preview",
    "world of dance",
    "zumba",
)

MUSIC_RELEASE_HINTS = (
    "club mix",
    "official hd",
    "official 4k",
    "original mix",
    "radio edit",
    "extended mix",
    "remix",
    "single",
)

MUSIC_RELEASE_PATTERNS = (
    re.compile(r"\b(?:official|alternate)\s+(?:music\s+)?video\b"),
    re.compile(r"\bfull\s+video\s+song\b"),
    re.compile(r"\b(?:feat|ft)\.?\b"),
)

PARTY_FOOTAGE_KEYWORDS = (
    "archive footage",
    "club 143",
    "club crowd",
    "club footage",
    "crowd dancing",
    "dance floor crowd",
    "dance floor footage",
    "dance party",
    "festival crowd",
    "nightclub crowd",
    " @ club",
    "party footage",
    "people dancing",
    "rave crowd",
    "real party",
    "sweaty crowd",
    "warehouse crowd",
    "warehouse rave footage",
)


@dataclass(frozen=True)
class StyleProfile:
    name: str
    style_keywords: tuple[str, ...]
    visual_keywords: tuple[str, ...]
    negative_keywords: tuple[str, ...] = DEFAULT_NEGATIVE_KEYWORDS


@dataclass(frozen=True)
class QueryPlan:
    style: str
    queries: tuple[str, ...]
    positive_keywords: tuple[str, ...]
    negative_keywords: tuple[str, ...]

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


FOOTAGE_TERMS = (
    "people dancing party footage",
    "friends dancing party footage",
    "club party people dancing footage",
    "nightclub people dancing b roll",
    "party crowd dancing live action footage",
    "dance club friends footage",
    "club celebration people dancing footage",
    "real dance floor crowd footage",
    "full hd nightclub crowd footage",
    "people dancing in nightclub footage",
    "packed dance floor footage",
    "real nightclub party footage",
    "rave crowd event footage",
    "festival crowd dancing footage",
    "underground nightclub footage",
    "old nightclub archive footage",
    "nightlife b roll footage",
    "clubgoers dancing footage",
    "real party people dancing footage",
    "friends dancing at party footage",
    "clubgoers dancing b roll footage",
    "disco dance floor archive footage",
    "bar nightclub crowd footage",
    "real moving atmospheric footage",
    "music mood live action footage",
)
PARTY_STOCK_READY_QUERIES = (
    "people dancing in nightclub footage",
    "dance celebrate people dancing footage",
    "people dancing party footage",
    "happy people dancing celebration footage",
    "friends dancing party footage",
)
PARTY_STOCK_PROFILE_NAMES = {
    "crowd",
    "dancer",
    "footage",
    "lastmile",
    "nightlife",
    "broll",
    "disco",
    "rave",
    "sweaty",
    "house",
}

CALM_FOOTAGE_TERMS = (
    "real moving atmospheric footage",
    "slow live action mood footage",
    "calm full hd visual footage",
    "natural movement footage",
    "soft light texture footage",
)


STYLE_PROFILES: dict[str, StyleProfile] = {
    "open": StyleProfile(
        name="open",
        style_keywords=("music mood", "live action", "atmospheric visual"),
        visual_keywords=(
            "real moving footage",
            "music driven visual footage",
            "atmospheric live action footage",
        ),
    ),
    "yoga": StyleProfile(
        name="yoga",
        style_keywords=("yoga", "meditation", "breathwork"),
        visual_keywords=(
            "yoga flow footage",
            "calm meditation studio footage",
            "slow mindful movement footage",
        ),
    ),
    "ambient": StyleProfile(
        name="ambient",
        style_keywords=("ambient", "downtempo", "relaxing music"),
        visual_keywords=(
            "slow atmospheric footage",
            "calm abstract natural footage",
            "soft light texture footage",
        ),
    ),
    "nature": StyleProfile(
        name="nature",
        style_keywords=("nature", "forest", "ocean"),
        visual_keywords=(
            "water movement footage",
            "forest light movement footage",
            "clouds leaves wind footage",
        ),
    ),
    "rap": StyleProfile(
        name="rap",
        style_keywords=("hip hop", "rap", "urban music"),
        visual_keywords=(
            "urban street performance footage",
            "hip hop dance footage",
            "city nightlife people footage",
        ),
    ),
    "dinner": StyleProfile(
        name="dinner",
        style_keywords=("lounge", "dinner", "warm evening"),
        visual_keywords=(
            "warm restaurant people footage",
            "cocktail bar ambient footage",
            "soft social evening footage",
        ),
    ),
    "techno": StyleProfile(
        name="techno",
        style_keywords=("techno", "industrial techno", "warehouse rave"),
        visual_keywords=(
            "warehouse crowd footage",
            "underground dance floor footage",
            "underground club footage",
            "sweaty crowd dancing footage",
        ),
    ),
    "industrial": StyleProfile(
        name="industrial",
        style_keywords=("industrial techno", "warehouse rave", "underground club"),
        visual_keywords=(
            "industrial club crowd footage",
            "warehouse dance floor footage",
            "raw concrete nightclub footage",
            "sweaty warehouse crowd footage",
        ),
    ),
    "night": StyleProfile(
        name="night",
        style_keywords=("dark club", "nightclub", "underground dance floor"),
        visual_keywords=(
            "dark nightclub crowd footage",
            "shadowy dance floor footage",
            "night club people dancing footage",
        ),
    ),
    "euphoric": StyleProfile(
        name="euphoric",
        style_keywords=("euphoric rave", "hands up crowd", "festival dance"),
        visual_keywords=(
            "hands up club crowd footage",
            "euphoric dance floor footage",
            "festival crowd dancing footage",
        ),
    ),
    "urban": StyleProfile(
        name="urban",
        style_keywords=("urban night", "city club", "street party"),
        visual_keywords=(
            "urban nightlife crowd footage",
            "city club dance floor footage",
            "neon street party footage",
        ),
    ),
    "sweaty": StyleProfile(
        name="sweaty",
        style_keywords=("sweaty club", "dense dance floor", "packed nightclub"),
        visual_keywords=(
            "sweaty crowd dancing footage",
            "packed club dance floor footage",
            "close dancing crowd footage",
        ),
    ),
    "house": StyleProfile(
        name="house",
        style_keywords=("house music", "deep house", "disco house"),
        visual_keywords=(
            "dance floor crowd footage",
            "people dancing club footage",
            "colorful nightclub footage",
        ),
    ),
    "minimal": StyleProfile(
        name="minimal",
        style_keywords=("minimal techno", "minimal house", "monochrome"),
        visual_keywords=(
            "dark club crowd footage",
            "underground party footage",
            "minimal dance floor footage",
        ),
    ),
    "rave": StyleProfile(
        name="rave",
        style_keywords=("rave", "club rave", "warehouse party"),
        visual_keywords=(
            "rave crowd footage",
            "hands up crowd footage",
            "club lights crowd footage",
        ),
    ),
    "abstract": StyleProfile(
        name="abstract",
        style_keywords=("experimental film", "macro video", "neon city"),
        visual_keywords=("moving footage", "live action footage", "night footage"),
    ),
    "dancer": StyleProfile(
        name="dancer",
        style_keywords=("people dancing", "dance floor crowd", "nightclub people"),
        visual_keywords=(
            "people dancing in nightclub footage",
            "dance floor crowd footage",
            "real party footage",
        ),
    ),
    "equalizer": StyleProfile(
        name="equalizer",
        style_keywords=("club crowd", "dance floor", "nightclub"),
        visual_keywords=("crowd footage", "people dancing footage", "party footage"),
    ),
    "tunnel": StyleProfile(
        name="tunnel",
        style_keywords=("night drive tunnel", "subway tunnel", "city tunnel"),
        visual_keywords=("pov footage", "driving footage", "urban night footage"),
    ),
    "laser": StyleProfile(
        name="laser",
        style_keywords=("laser", "laser show", "green laser"),
        visual_keywords=(
            "club lights crowd footage",
            "laser show crowd footage",
            "rave lights dancing footage",
        ),
    ),
    "crowd": StyleProfile(
        name="crowd",
        style_keywords=("crowd", "festival crowd", "club crowd"),
        visual_keywords=(
            "hands up crowd footage",
            "dance floor crowd footage",
            "stage lights crowd footage",
        ),
    ),
    "footage": StyleProfile(
        name="footage",
        style_keywords=("real party", "nightclub crowd", "archive club"),
        visual_keywords=("club footage", "party footage", "dance floor footage"),
    ),
    "nightlife": StyleProfile(
        name="nightlife",
        style_keywords=("nightlife", "clubgoers", "nightclub b roll"),
        visual_keywords=(
            "clubgoers dancing footage",
            "nightlife crowd footage",
            "bar club dance floor footage",
        ),
    ),
    "broll": StyleProfile(
        name="broll",
        style_keywords=("club b roll", "party b roll", "nightlife b roll"),
        visual_keywords=(
            "real club b roll footage",
            "party people b roll footage",
            "dance floor b roll footage",
        ),
    ),
    "lastmile": StyleProfile(
        name="lastmile",
        style_keywords=(
            "people dancing party",
            "nightclub people",
            "friends dancing",
        ),
        visual_keywords=(
            "real party people dancing footage",
            "clubgoers dancing b roll footage",
            "crowd dancing live action footage",
        ),
    ),
    "disco": StyleProfile(
        name="disco",
        style_keywords=("disco", "disco dance floor", "old disco club"),
        visual_keywords=(
            "disco crowd footage",
            "people dancing disco footage",
            "disco dance floor archive footage",
        ),
    ),
    "archive": StyleProfile(
        name="archive",
        style_keywords=("archive nightclub", "old club footage", "vintage party"),
        visual_keywords=(
            "nightclub archive footage",
            "old nightclub dance footage",
            "archive dance floor footage",
        ),
    ),
    "retro": StyleProfile(
        name="retro",
        style_keywords=("retro commercial", "vintage commercial", "80s commercial"),
        visual_keywords=(
            "dance montage",
            "archive footage",
            "old tv commercial montage",
        ),
    ),
}


def build_query_plan(style: str = "techno", max_queries: int = 18) -> QueryPlan:
    names = normalize_style_names(style)
    profiles = [STYLE_PROFILES[name] for name in names if name in STYLE_PROFILES]

    if not profiles:
        profiles = [STYLE_PROFILES["open"], STYLE_PROFILES["abstract"]]

    positive_keywords = tuple(
        dedupe_preserve_order(
            keyword
            for profile in profiles
            for keyword in (*profile.style_keywords, *profile.visual_keywords)
        )
    )
    negative_keywords = tuple(
        dedupe_preserve_order(
            keyword for profile in profiles for keyword in profile.negative_keywords
        )
    )
    queries: list[str] = []
    footage_terms = footage_terms_for_profiles(profiles)

    if should_prioritize_party_stock_queries(profiles):
        queries.extend(PARTY_STOCK_READY_QUERIES)

    for profile in profiles:
        queries.append(f"{profile.style_keywords[0]} {profile.visual_keywords[0]}")
        queries.append(f"{profile.style_keywords[0]} {footage_terms[0]}")

    for profile in profiles:
        for style_keyword in profile.style_keywords:
            for visual_keyword in (*profile.visual_keywords[:2], *footage_terms[:2]):
                queries.append(f"{style_keyword} {visual_keyword}")

    for visual_term in footage_terms:
        queries.append(f"{profiles[0].name} {visual_term}")

    return QueryPlan(
        style="+".join(profile.name for profile in profiles),
        queries=tuple(dedupe_preserve_order(queries)[: max(1, max_queries)]),
        positive_keywords=positive_keywords,
        negative_keywords=negative_keywords,
    )


def should_prioritize_party_stock_queries(profiles: list[StyleProfile]) -> bool:
    if not profiles:
        return False

    profile_names = {profile.name for profile in profiles}
    return bool(profile_names.intersection(PARTY_STOCK_PROFILE_NAMES))


def footage_terms_for_profiles(
    profiles: list[StyleProfile],
) -> tuple[str, ...]:
    calm_profile_names = {"open", "yoga", "ambient", "nature", "dinner"}

    if profiles and all(profile.name in calm_profile_names for profile in profiles):
        return CALM_FOOTAGE_TERMS

    return FOOTAGE_TERMS


def normalize_style_names(style: str) -> list[str]:
    raw_names = [
        item.strip().lower().replace("_", "-")
        for chunk in style.split("+")
        for item in chunk.split(",")
    ]
    aliases = {
        "people": "dancer",
        "open": "open",
        "general": "open",
        "music": "open",
        "mood": "open",
        "visual": "open",
        "visuals": "open",
        "movement": "open",
        "dance": "dancer",
        "dancing": "dancer",
        "live": "footage",
        "real": "footage",
        "real-video": "footage",
        "party": "footage",
        "b-roll": "broll",
        "broll": "broll",
        "clubgoer": "nightlife",
        "clubgoers": "nightlife",
        "night-life": "nightlife",
        "nightlife": "nightlife",
        "disco": "disco",
        "archive": "archive",
        "archival": "archive",
        "commercial": "retro",
        "commercials": "retro",
        "werbespot": "retro",
        "werbespots": "retro",
        "balloon": "crowd",
        "ballon": "crowd",
        "plush": "crowd",
        "plüschtier": "crowd",
        "unicorn": "crowd",
        "einhorn": "crowd",
        "hiphop": "rap",
        "hip-hop": "rap",
        "trap": "rap",
        "drill": "rap",
        "meditation": "yoga",
        "breath": "yoga",
        "relax": "ambient",
        "relaxing": "ambient",
        "calm": "ambient",
        "chill": "ambient",
        "visualizer": "equalizer",
        "lasers": "laser",
        "raves": "rave",
        "minimal-techno": "minimal",
        "deep-house": "house",
        "dark": "night",
        "dark-techno": "night",
        "nightclub": "night",
        "industrial-techno": "industrial",
        "warehouse": "industrial",
        "underground": "industrial",
        "euphoria": "euphoric",
        "uplifting": "euphoric",
        "festival": "euphoric",
        "city": "urban",
        "neon-city": "urban",
        "heavy": "sweaty",
    }
    names: list[str] = []

    for name in raw_names:
        names.extend(style_names_for_token(name, aliases))

    return dedupe_preserve_order(names)


def style_names_for_token(name: str, aliases: dict[str, str]) -> list[str]:
    if not name:
        return []

    if name in STYLE_PROFILES:
        return [name]

    aliased = aliases.get(name)
    if aliased:
        return [aliased]

    checks = (
        ("minimal", ("minimal", "microhouse")),
        ("yoga", ("yoga", "meditation", "breath", "mindful", "zen")),
        ("ambient", ("ambient", "downtempo", "relax", "calm", "chill", "spa")),
        ("nature", ("nature", "forest", "ocean", "water", "mountain", "plants")),
        ("rap", ("rap", "hip hop", "hip-hop", "trap", "drill")),
        ("dinner", ("dinner", "lounge", "bar", "restaurant", "cocktail")),
        ("open", ("open", "music", "mood", "visual", "movement")),
        ("house", ("house", "disco")),
        ("techno", ("techno",)),
        ("rave", ("rave", "trance", "acid")),
        ("industrial", ("industrial", "warehouse", "underground", "factory")),
        ("night", ("dark", "night", "shadow", "black", "void")),
        ("euphoric", ("euphoric", "euphoria", "release", "hands up")),
        ("urban", ("urban", "city", "street", "metro", "neon")),
        ("sweaty", ("sweaty", "sweat", "dense", "packed", "heavy")),
        ("retro", ("retro", "vintage", "commercial", "80s", "90s")),
        ("tunnel", ("tunnel", "subway", "metro", "drive")),
        ("abstract", ("abstract", "macro", "neon")),
        (
            "crowd",
            (
                "crowd",
                "people",
                "friends",
                "club",
                "balloon",
                "ballon",
                "plush",
                "plüschtier",
                "unicorn",
                "einhorn",
                "prop",
            ),
        ),
        ("dancer", ("dance", "dancer", "dancing")),
        ("footage", ("footage", "live action", "real event", "party")),
    )

    return [
        profile
        for profile, keywords in checks
        if any(keyword in name for keyword in keywords)
    ]


def candidate_has_negative_keyword(
    candidate: ProviderCandidate,
    negative_keywords: tuple[str, ...] = DEFAULT_NEGATIVE_KEYWORDS,
) -> bool:
    haystack = candidate_search_haystack(candidate)
    if any(keyword.lower() in haystack for keyword in negative_keywords):
        return True

    return candidate_has_music_release_shape(candidate)


def candidate_search_haystack(candidate: ProviderCandidate) -> str:
    return " ".join(
        str(value or "")
        for value in (
            candidate.title,
            candidate.channel,
            candidate.url,
            candidate.raw.get("tags"),
            candidate.raw.get("description"),
            candidate.raw.get("provider_page"),
            candidate.raw.get("webpage_url"),
        )
    ).lower()


def candidate_has_music_release_shape(candidate: ProviderCandidate) -> bool:
    title = str(candidate.title or "").lower()

    if not title or has_party_footage_signal(title):
        return False

    if any(pattern.search(title) for pattern in MUSIC_RELEASE_PATTERNS):
        return " - " in title or " | " in title or "(" in title or "[" in title

    if has_music_release_separator(title):
        return True

    return any(hint in title for hint in MUSIC_RELEASE_HINTS)


def has_party_footage_signal(text: str) -> bool:
    return any(keyword in text for keyword in PARTY_FOOTAGE_KEYWORDS)


def has_music_release_separator(title: str) -> bool:
    return any(separator in title for separator in (" - ", " | ", " – ", " — "))


def dedupe_preserve_order(values) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []

    for value in values:
        normalized = str(value).strip()

        if not normalized or normalized in seen:
            continue

        seen.add(normalized)
        result.append(normalized)

    return result
