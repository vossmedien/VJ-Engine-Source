from __future__ import annotations

import json
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .curator import Curator, CuratorConfig, build_curator
from .database import PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID, database_session
from .provider_readiness import configured_env_key, sanitize_error


DEFAULT_STOCK_INGEST_STYLE = "real dance floor crowd party footage"
DEFAULT_STOCK_PROVIDER_IDS = (PEXELS_PROVIDER_ID, PIXABAY_PROVIDER_ID)


@dataclass(frozen=True)
class StockIngestSmokeOptions:
    style: str = DEFAULT_STOCK_INGEST_STYLE
    target_count: int = 1
    max_downloads: int = 3
    per_query_limit: int = 8
    min_candidate_duration_seconds: float = 5
    max_candidate_duration_seconds: float = 180
    provider_ids: tuple[str, ...] = field(default_factory=lambda: DEFAULT_STOCK_PROVIDER_IDS)


def live_stock_ingest_smoke_report(
    data_dir: Path | None = None,
    options: StockIngestSmokeOptions | None = None,
    *,
    providers: dict[str, Any] | None = None,
) -> dict[str, object]:
    opts = options or StockIngestSmokeOptions()
    provider_overrides = providers or {}

    if data_dir is None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            return stock_ingest_smoke_report_at(
                Path(temporary_directory),
                opts,
                provider_overrides,
                temporary=True,
            )

    return stock_ingest_smoke_report_at(
        data_dir,
        opts,
        provider_overrides,
        temporary=False,
    )


def stock_ingest_smoke_report_at(
    data_dir: Path,
    options: StockIngestSmokeOptions,
    providers: dict[str, Any],
    *,
    temporary: bool,
) -> dict[str, object]:
    results = [
        stock_provider_ingest_result(
            data_dir / provider_id,
            provider_id,
            options,
            providers.get(provider_id),
        )
        for provider_id in options.provider_ids
    ]
    ready_provider_ids = [
        str(result["id"])
        for result in results
        if result.get("readyAssetCount", 0)
    ]

    return {
        "ok": set(ready_provider_ids) == set(options.provider_ids),
        "style": options.style,
        "targetCount": options.target_count,
        "maxDownloads": options.max_downloads,
        "perQueryLimit": options.per_query_limit,
        "providerIds": list(options.provider_ids),
        "readyProviderIds": ready_provider_ids,
        "temporaryDataDir": temporary,
        "providers": results,
    }


def stock_provider_ingest_result(
    data_dir: Path,
    provider_id: str,
    options: StockIngestSmokeOptions,
    provider: Any | None,
) -> dict[str, object]:
    env_keys = stock_provider_env_keys(provider_id)
    configured_env = configured_env_key(env_keys)
    result: dict[str, object] = {
        "id": provider_id,
        "configured": configured_env is not None or provider is not None,
        "configuredEnv": configured_env,
        "credentialEnv": env_keys[0] if env_keys else None,
        "credentialAliases": list(env_keys[1:]),
    }

    if configured_env is None and provider is None:
        return {
            **result,
            "ok": False,
            "status": "missing-credentials",
            "reason": f"{env_keys[0]} is not configured" if env_keys else "unsupported provider",
            "readyAssetCount": 0,
            "readyAssets": [],
        }

    config = CuratorConfig(
        style=options.style,
        target_count=max(1, options.target_count),
        max_downloads=max(1, options.max_downloads),
        per_query_limit=max(1, options.per_query_limit),
        min_candidate_duration_seconds=max(0, options.min_candidate_duration_seconds),
        max_candidate_duration_seconds=max(0, options.max_candidate_duration_seconds),
        provider_ids=(provider_id,),
        source_metadata={"operation_scope": "live-stock-ingest-smoke"},
    )
    curator = Curator([provider], config) if provider is not None else build_curator(config, data_dir)
    summary = curator.run(data_dir)
    ready_assets = ready_asset_summaries(data_dir, summary.ready_asset_ids)

    return {
        **result,
        "ok": len(summary.ready_asset_ids) >= max(1, options.target_count),
        "status": summary.status,
        "summary": sanitized_summary(summary.to_dict()),
        "readyAssetCount": len(summary.ready_asset_ids),
        "readyAssets": ready_assets,
    }


def ready_asset_summaries(data_dir: Path, asset_ids: list[str]) -> list[dict[str, object]]:
    if not asset_ids:
        return []

    placeholders = ",".join("?" for _ in asset_ids)
    with database_session(data_dir / "library.sqlite3") as connection:
        rows = connection.execute(
            f"""
            SELECT id, title, provider_id, status, duration_seconds, width, height,
                   motion, quality_score, error_message, metadata_json
            FROM assets
            WHERE id IN ({placeholders})
            ORDER BY created_at
            """,
            tuple(asset_ids),
        ).fetchall()

    return [ready_asset_summary(row) for row in rows]


def ready_asset_summary(row: Any) -> dict[str, object]:
    metadata = safe_json_object(row["metadata_json"])
    provider_metadata = safe_json_object(
        metadata.get("provider", {}).get("metadata")
        if isinstance(metadata.get("provider"), dict)
        else {}
    )

    return {
        "id": row["id"],
        "providerId": row["provider_id"],
        "title": row["title"],
        "status": row["status"],
        "durationSeconds": float(row["duration_seconds"] or 0),
        "width": int(row["width"] or 0),
        "height": int(row["height"] or 0),
        "motion": float(row["motion"] or 0),
        "quality": float(row["quality_score"] or 0),
        "error": row["error_message"],
        "providerPage": provider_metadata.get("provider_page"),
        "description": provider_metadata.get("description"),
        "tags": provider_metadata.get("tags"),
    }


def sanitized_summary(summary: dict[str, object]) -> dict[str, object]:
    provider_errors = summary.get("provider_errors")

    if isinstance(provider_errors, dict):
        summary = {
            **summary,
            "provider_errors": {
                str(key): sanitize_error(Exception(str(value)))
                for key, value in provider_errors.items()
            },
        }

    return summary


def stock_provider_env_keys(provider_id: str) -> tuple[str, ...]:
    if provider_id == PEXELS_PROVIDER_ID:
        return ("PEXELS_API_KEY",)

    if provider_id == PIXABAY_PROVIDER_ID:
        return ("PIXABAY_API_KEY", "PEXABAY_API_KEY")

    return ()


def safe_json_object(value: object) -> dict[str, Any]:
    if isinstance(value, dict):
        return value

    if isinstance(value, str) and value:
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return {}

        return parsed if isinstance(parsed, dict) else {}

    return {}
