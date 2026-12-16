from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from collections.abc import Mapping
from typing import Any

TRACK_ID_PATTERN = re.compile(r"^[a-zA-Z0-9:_-]{2,160}$")
SOURCE_PATTERN = re.compile(r"[^a-zA-Z0-9:_-]+")
TRACK_ALIAS_KEYS = ("track_ids", "trackIds")
CANONICAL_TRACK_ID_KEYS = ("canonical_track_id", "canonicalTrackId")
CONTEXT_KEYS = (
    "artist",
    "bpm",
    "contextSource",
    "contextSummary",
    "genre",
    "lyricsSummary",
    "title",
    "trackId",
    "track_id",
)


def visual_asset_link_allowed(
    connection: sqlite3.Connection,
    asset_id: str,
    source_metadata: Mapping[str, Any] | None,
) -> bool:
    if not source_metadata:
        return True

    excluded = source_metadata.get("excluded_asset_ids")
    if isinstance(excluded, list | tuple) and asset_id in {
        str(value).strip() for value in excluded
    }:
        return False

    limit = positive_link_limit(source_metadata.get("max_track_links_per_asset"))
    track_ids = unique_track_ids(collect_track_ids(source_metadata))
    if limit is None or not track_ids:
        return True

    requested = {
        resolve_first_canonical_track_id(connection, [track_id])
        for track_id in track_ids
    }
    existing = {
        str(row["canonical_track_id"])
        for row in connection.execute(
            """
            SELECT DISTINCT canonical_track_id FROM visual_asset_links
            WHERE asset_id = ?
            """,
            (asset_id,),
        ).fetchall()
    }
    return len(existing | requested) <= limit


def positive_link_limit(value: object) -> int | None:
    try:
        limit = int(float(str(value)))
    except (TypeError, ValueError):
        return None
    return max(1, min(100, limit)) if limit > 0 else None


def upsert_visual_asset_links(
    connection: sqlite3.Connection,
    *,
    asset_id: str,
    provider_id: str,
    source_metadata: Mapping[str, Any] | None,
    source_url: str | None = None,
) -> int:
    if not source_metadata:
        return 0

    structured_links = source_metadata.get("track_links")
    if not isinstance(structured_links, list):
        return 0
    return upsert_structured_visual_asset_links(
        connection,
        asset_id=asset_id,
        provider_id=provider_id,
        links=structured_links,
        source_url=source_url,
    )


def upsert_structured_visual_asset_links(
    connection: sqlite3.Connection,
    *,
    asset_id: str,
    provider_id: str,
    links: list[Any],
    source_url: str | None,
) -> int:
    linked_count = 0
    seen: set[tuple[str, str]] = set()

    for raw_link in links[:20]:
        if not isinstance(raw_link, Mapping):
            continue

        canonical_candidates = [
            track_id
            for key in CANONICAL_TRACK_ID_KEYS
            for track_id in clean_track_ids(raw_link.get(key))
        ]
        alias_candidates = unique_track_ids(structured_track_ids(raw_link))
        candidates = unique_track_ids([*canonical_candidates, *alias_candidates])
        if not candidates:
            continue

        canonical_track_id = resolve_first_canonical_track_id(connection, candidates)
        source = link_source(provider_id, raw_link)
        identity = (canonical_track_id, source)
        if identity in seen:
            continue
        seen.add(identity)

        context_json = json.dumps(track_context(raw_link), sort_keys=True)
        created_from = link_created_from(raw_link, source_url)
        match_score = link_match_score(raw_link)
        connection.execute(
            """
            INSERT INTO visual_asset_links (
              canonical_track_id, asset_id, source, match_score, created_from, context_json,
              updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(canonical_track_id, asset_id, source) DO UPDATE SET
              match_score = max(visual_asset_links.match_score, excluded.match_score),
              created_from = excluded.created_from,
              context_json = excluded.context_json,
              updated_at = CURRENT_TIMESTAMP
            """,
            (
                canonical_track_id,
                asset_id,
                source,
                match_score,
                created_from,
                context_json,
            ),
        )
        linked_count += 1

    return linked_count


def resolve_first_canonical_track_id(
    connection: sqlite3.Connection,
    track_ids: list[str],
) -> str:
    for track_id in track_ids:
        direct = connection.execute(
            """
            SELECT id FROM canonical_tracks
            WHERE id = ? OR canonical_key = ?
            LIMIT 1
            """,
            (track_id, track_id),
        ).fetchone()
        if direct:
            return str(direct["id"])

        identifier = connection.execute(
            """
            SELECT canonical_track_id FROM track_identifiers
            WHERE value = ?
            ORDER BY CASE identifier_type WHEN 'id' THEN 0 ELSE 1 END
            LIMIT 1
            """,
            (track_id,),
        ).fetchone()
        if identifier:
            return str(identifier["canonical_track_id"])

    return resolve_canonical_track_id(connection, track_ids[0])


def resolve_canonical_track_id(
    connection: sqlite3.Connection,
    track_id: str,
) -> str:
    direct = connection.execute(
        """
        SELECT id FROM canonical_tracks
        WHERE id = ? OR canonical_key = ?
        LIMIT 1
        """,
        (track_id, track_id),
    ).fetchone()
    if direct:
        return str(direct["id"])

    identifier = connection.execute(
        """
        SELECT canonical_track_id FROM track_identifiers
        WHERE value = ?
        ORDER BY CASE identifier_type WHEN 'id' THEN 0 ELSE 1 END
        LIMIT 1
        """,
        (track_id,),
    ).fetchone()
    if identifier:
        return str(identifier["canonical_track_id"])

    digest = hashlib.sha256(track_id.encode("utf-8")).hexdigest()[:32]
    canonical_track_id = f"provisional:{digest}"
    connection.execute(
        """
        INSERT OR IGNORE INTO canonical_tracks (
          id, canonical_key, title, artist
        ) VALUES (?, ?, ?, '')
        """,
        (canonical_track_id, canonical_track_id, track_id),
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO track_identifiers (
          canonical_track_id, provider, identifier_type, value
        ) VALUES (?, 'external', 'source-id', ?)
        """,
        (canonical_track_id, track_id),
    )
    return canonical_track_id


def collect_track_ids(value: Any) -> list[str]:
    if not isinstance(value, Mapping):
        return []
    links = value.get("track_links")
    if not isinstance(links, list):
        return []
    return unique_track_ids(
        [track_id for link in links for track_id in structured_track_ids(link)]
    )


def structured_track_ids(value: Any) -> list[str]:
    if not isinstance(value, Mapping):
        return []
    canonical = [
        track_id
        for key in CANONICAL_TRACK_ID_KEYS
        for track_id in clean_track_ids(value.get(key))
    ]
    aliases = [
        track_id
        for key in TRACK_ALIAS_KEYS
        for track_id in clean_track_ids(value.get(key))
    ]
    return [*canonical, *aliases]


def clean_track_ids(value: Any) -> list[str]:
    if isinstance(value, list):
        return [track_id for item in value for track_id in clean_track_ids(item)]

    if isinstance(value, tuple):
        return [track_id for item in value for track_id in clean_track_ids(item)]

    if not isinstance(value, str):
        return []

    cleaned = value.strip()
    return [cleaned] if TRACK_ID_PATTERN.match(cleaned) else []


def unique_track_ids(track_ids: list[str]) -> list[str]:
    return list(dict.fromkeys(track_ids))[:20]


def link_source(provider_id: str, metadata: Mapping[str, Any]) -> str:
    provider = clean_source_part(provider_id) or "provider"
    raw_source = metadata.get("link_source") or metadata.get("source")
    source_part = clean_source_part(raw_source)

    if not source_part or source_part == provider:
        return provider

    return f"{provider}:{source_part}"[:96]


def clean_source_part(value: Any) -> str:
    if not isinstance(value, str):
        return ""

    return SOURCE_PATTERN.sub("-", value.strip()).strip("-")[:48]


def link_created_from(
    metadata: Mapping[str, Any],
    source_url: str | None,
) -> str | None:
    for value in (
        source_url,
        metadata.get("event_run_id"),
        metadata.get("curator_run_id"),
        metadata.get("provider_page"),
        metadata.get("external_id"),
    ):
        cleaned = clean_optional_text(value, 300)

        if cleaned:
            return cleaned

    return None


def link_match_score(metadata: Mapping[str, Any]) -> float:
    value = metadata.get("match_score") or metadata.get("matchScore")

    if isinstance(value, int | float):
        return max(0, min(float(value), 100))

    return 1.0


def track_context(metadata: Mapping[str, Any]) -> dict[str, Any]:
    nested = metadata.get("track_context") or metadata.get("trackContext")

    if isinstance(nested, Mapping):
        return json_safe_object(nested)

    context = {
        key: metadata[key]
        for key in CONTEXT_KEYS
        if key in metadata
    }
    return json_safe_object(context)


def json_safe_object(value: Mapping[Any, Any]) -> dict[str, Any]:
    return {
        str(key): json_safe_value(nested)
        for key, nested in value.items()
        if clean_optional_text(str(key), 80)
    }


def json_safe_value(value: Any) -> Any:
    if value is None or isinstance(value, bool | int | float | str):
        return value

    if isinstance(value, Mapping):
        return json_safe_object(value)

    if isinstance(value, list | tuple):
        return [json_safe_value(item) for item in value[:20]]

    return str(value)


def clean_optional_text(value: Any, limit: int) -> str | None:
    if not isinstance(value, str):
        return None

    cleaned = " ".join(value.split()).strip()
    return cleaned[:limit] if cleaned else None
