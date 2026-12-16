from __future__ import annotations

import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Protocol

from .database import (
    LOCAL_PROVIDER_ID,
    PEXELS_PROVIDER_ID,
    PIXABAY_PROVIDER_ID,
    YOUTUBE_PROVIDER_ID,
    database_session,
)
from .cancel_signals import WorkerCancelled, install_cancel_signal_handlers, restore_signal_handlers
from .curator_cache import enforce_cache_quota
from .curator_asset_metadata import merge_asset_source_metadata
from .curator_asset_quality import (
    asset_matches_filters,
    count_assets,
    count_ready_assets,
    load_asset_quality,
)
from .curator_fallback import (
    append_fallback_ready_asset,
    prefer_ready_library_asset,
)
from .curator_filters import (
    candidate_is_excluded_by_keywords,
    candidate_matches_required_content,
)
from .curator_stock_paging import stock_page_for_curator
from .curator_query_budget import (
    MAX_CURATOR_QUERY_PLAN,
    query_window_for_curator,
    result_limit_for_provider,
)
from .curator_provider_limits import (
    candidate_matches_duration,
    provider_download_limit_for_curator,
)
from .curator_state import (
    append_ready_asset_id,
    candidate_already_downloaded,
    candidate_previous_attempt_status,
    count_candidate_status,
    create_curator_run,
    finish_curator_run,
    record_candidate,
    refresh_asset_counts,
    reuse_existing_candidate,
)
from .ingest import IngestResult
from .party_quality import reject_asset_if_party_quality_failed
from .providers import ProviderCandidate, ProviderError
from .providers.local_folder import LocalFolderProvider, LocalFolderProviderConfig
from .providers.stock import PexelsProvider, PixabayProvider, StockProviderConfig
from .providers.youtube import (
    YouTubeProvider,
    YouTubeProviderConfig,
    provider_blocklist_from_database,
)
from .query_planner import build_query_plan
from .runtime import ensure_runtime_paths


class CuratorProvider(Protocol):
    provider_id: str
    priority: int
    enabled: bool

    def search(self, query: str, limit: int = 8) -> list[ProviderCandidate]: ...

    def download_candidate(
        self,
        candidate: ProviderCandidate,
        data_dir: Path | None = None,
    ) -> IngestResult: ...


@dataclass(frozen=True)
class CuratorConfig:
    style: str = "techno"
    target_count: int = 8
    max_downloads: int = 4
    per_query_limit: int = 5
    cache_quota_mb: int = 1024
    min_candidate_duration_seconds: float = 1.0
    max_candidate_duration_seconds: float = 420.0
    provider_ids: tuple[str, ...] = ()
    local_paths: tuple[Path, ...] = ()
    min_quality_score: float = 0
    required_tags: tuple[str, ...] = ()
    rejected_tags: tuple[str, ...] = ()
    source_metadata: dict[str, object] | None = None


@dataclass
class CuratorSummary:
    run_id: str
    style: str
    status: str = "running"
    queries: list[str] = field(default_factory=list)
    providers: list[str] = field(default_factory=list)
    candidates_seen: int = 0
    candidates_selected: int = 0
    candidates_rejected: int = 0
    downloads_attempted: int = 0
    ready_assets: int = 0
    ready_asset_ids: list[str] = field(default_factory=list)
    duplicate_assets: int = 0
    quality_filtered: int = 0
    provider_errors: dict[str, str] = field(default_factory=dict)
    candidate_status_counts: dict[str, int] = field(default_factory=dict)
    quota: dict[str, object] = field(default_factory=dict)

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


class Curator:
    def __init__(self, providers: list[CuratorProvider], config: CuratorConfig) -> None:
        self.providers = sorted(
            [provider for provider in providers if provider.enabled],
            key=lambda provider: provider.priority,
            reverse=True,
        )
        self.config = config

    def run(self, data_dir: Path | None = None) -> CuratorSummary:
        runtime_paths = ensure_runtime_paths(data_dir)
        run_id = f"curator_{uuid.uuid4().hex}"
        plan = build_query_plan(
            self.config.style,
            max_queries=MAX_CURATOR_QUERY_PLAN,
        )
        quality_style = f"{plan.style}|{self.config.style}"
        queries = query_window_for_curator(plan.queries, self.config)
        summary = CuratorSummary(
            run_id=run_id,
            style=plan.style,
            queries=list(queries),
            providers=[provider.provider_id for provider in self.providers],
        )

        signal_handlers = install_cancel_signal_handlers()
        seen_candidates: set[tuple[str, str]] = set()
        provider_download_counts = {
            provider.provider_id: 0 for provider in self.providers
        }
        provider_download_limit = max(
            1,
            (self.config.max_downloads + max(1, len(self.providers)) - 1)
            // max(1, len(self.providers)),
        )
        quota_bytes = max(0, self.config.cache_quota_mb) * 1024 * 1024

        try:
            with database_session(runtime_paths.database) as connection:
                create_curator_run(connection, summary)
                ready_before = count_ready_assets(connection, self.config)
                if prefer_ready_library_asset(self.config):
                    append_fallback_ready_asset(connection, summary, self.config)

            for query in queries:
                if should_stop_discovery(summary, ready_before, self.config):
                    break

                for provider in self.providers:
                    if should_stop_discovery(summary, ready_before, self.config):
                        break

                    try:
                        candidates = provider.search(
                            query,
                            result_limit_for_provider(
                                provider.provider_id,
                                self.config.per_query_limit,
                            ),
                        )
                    except (ProviderError, OSError, ValueError) as error:
                        summary.provider_errors[provider.provider_id] = str(error)[:500]
                        continue

                    for candidate in candidates:
                        if should_stop_discovery(summary, ready_before, self.config):
                            break

                        key = (candidate.provider_id, candidate.external_id)
                        status = "candidate"
                        summary.candidates_seen += 1

                        if key in seen_candidates:
                            status = "duplicate-candidate"
                            summary.candidates_rejected += 1
                        elif candidate_is_excluded_by_keywords(
                            candidate,
                            plan.negative_keywords,
                            quality_style,
                        ):
                            status = "rejected"
                            summary.candidates_rejected += 1
                        elif not candidate_matches_required_content(
                            candidate,
                            plan.style,
                        ):
                            status = "off-topic"
                            summary.candidates_rejected += 1
                        elif not candidate_matches_duration(candidate, self.config):
                            status = "duration-filtered"
                            summary.candidates_rejected += 1
                        else:
                            with database_session(runtime_paths.database) as connection:
                                previous_attempt = candidate_previous_attempt_status(
                                    connection,
                                    candidate,
                                )

                            if previous_attempt:
                                status = previous_attempt
                                summary.candidates_rejected += 1
                            else:
                                seen_candidates.add(key)
                                status = "selected"
                                summary.candidates_selected += 1

                            if status == "already-downloaded":
                                with database_session(
                                    runtime_paths.database
                                ) as connection:
                                    reused_asset_id = reuse_existing_candidate(
                                        connection,
                                        candidate,
                                        self.config.source_metadata,
                                    )

                                if reused_asset_id:
                                    append_ready_asset_id(
                                        summary,
                                        reused_asset_id,
                                    )

                        with database_session(runtime_paths.database) as connection:
                            record_candidate(connection, candidate, status)
                        count_candidate_status(summary, status)

                        if status != "selected":
                            continue

                        provider_download_count = provider_download_counts.get(
                            provider.provider_id,
                            0,
                        )
                        effective_provider_download_limit = (
                            provider_download_limit_for_curator(
                                self.config,
                                provider.provider_id,
                                provider_download_limit,
                            )
                        )
                        if (
                            provider_download_count
                            >= effective_provider_download_limit
                        ):
                            with database_session(runtime_paths.database) as connection:
                                record_candidate(
                                    connection,
                                    candidate,
                                    "provider-budget-deferred",
                                )
                            count_candidate_status(
                                summary,
                                "provider-budget-deferred",
                            )
                            continue

                        summary.downloads_attempted += 1
                        provider_download_counts[provider.provider_id] = (
                            provider_download_count + 1
                        )
                        try:
                            result = provider.download_candidate(candidate, data_dir)
                        except Exception as error:
                            error_key = (
                                f"{provider.provider_id}:{candidate.external_id}"
                            )
                            summary.provider_errors[error_key] = str(error)[:500]

                            with database_session(runtime_paths.database) as connection:
                                record_candidate(connection, candidate, "error")
                                count_candidate_status(summary, "error")

                            continue
                        finally:
                            summary.quota = enforce_cache_quota(
                                Path(runtime_paths.cache),
                                quota_bytes,
                            )

                        with database_session(runtime_paths.database) as connection:
                            asset_quality = load_asset_quality(
                                connection,
                                result.asset_id,
                            )
                            party_rejection = reject_asset_if_party_quality_failed(
                                connection,
                                result.asset_id,
                                self.config.style,
                            )
                            matched_quality = asset_matches_filters(
                                asset_quality,
                                self.config,
                            )
                            final_status = result.status

                            if result.status == "ready" and (party_rejection or not matched_quality):
                                final_status = "quality-filtered"
                                summary.quality_filtered += 1
                            elif (
                                result.status == "ready"
                                and merge_asset_source_metadata(
                                    connection,
                                    result.asset_id,
                                    self.config.source_metadata,
                                )
                            ):
                                append_ready_asset_id(
                                    summary,
                                    result.asset_id,
                                )
                            elif (
                                result.status == "duplicate"
                                and result.duplicate_of
                                and merge_asset_source_metadata(
                                    connection,
                                    result.duplicate_of,
                                    self.config.source_metadata,
                                )
                            ):
                                append_ready_asset_id(
                                    summary,
                                    result.duplicate_of,
                                )

                            record_candidate(connection, candidate, final_status)
                            count_candidate_status(summary, final_status)
                            ready_count = count_ready_assets(connection, self.config)
                            duplicate_count = count_assets(connection, "duplicate")

                        summary.ready_assets = ready_count
                        summary.duplicate_assets = duplicate_count

                        if should_stop_discovery(summary, ready_before, self.config):
                            break

            summary.quota = enforce_cache_quota(Path(runtime_paths.cache), quota_bytes)
            summary.status = "completed"
        except WorkerCancelled as error:
            summary.status = "cancelled"
            summary.provider_errors["curator"] = str(error)[:500]
        except Exception as error:
            summary.status = "error"
            summary.provider_errors["curator"] = str(error)[:500]
            raise
        finally:
            restore_signal_handlers(signal_handlers)
            with database_session(runtime_paths.database) as connection:
                if summary.status == "completed":
                    append_fallback_ready_asset(connection, summary, self.config)
                refresh_asset_counts(connection, summary, self.config)
                finish_curator_run(connection, summary)

        return summary


def build_curator(
    config: CuratorConfig,
    data_dir: Path | None = None,
) -> Curator:
    runtime_paths = ensure_runtime_paths(data_dir)
    enabled_provider_ids = set(
        config.provider_ids or load_enabled_provider_ids(Path(runtime_paths.database))
    )
    providers: list[CuratorProvider] = []

    if LOCAL_PROVIDER_ID in enabled_provider_ids:
        local_paths = config.local_paths or (Path(runtime_paths.root) / "local",)
        providers.append(
            LocalFolderProvider(
                LocalFolderProviderConfig(
                    paths=tuple(Path(path) for path in local_paths),
                    enabled=True,
                )
            )
        )

    if PEXELS_PROVIDER_ID in enabled_provider_ids:
        providers.append(
            PexelsProvider(
                StockProviderConfig(
                    enabled=True,
                    api_key_env="PEXELS_API_KEY",
                    page=stock_page_for_curator(config),
                )
            )
        )

    if PIXABAY_PROVIDER_ID in enabled_provider_ids:
        providers.append(
            PixabayProvider(
                StockProviderConfig(
                    enabled=True,
                    api_key_env="PIXABAY_API_KEY",
                    api_key_env_aliases=("PEXABAY_API_KEY",),
                    page=stock_page_for_curator(config),
                )
            )
        )

    if YOUTUBE_PROVIDER_ID in enabled_provider_ids:
        try:
            providers.append(
                YouTubeProvider(
                    blocklist=provider_blocklist_from_database(
                        Path(runtime_paths.database)
                    ),
                    config=youtube_config_for_curator(config),
                )
            )
        except ProviderError:
            pass

    return Curator(providers, config)


def youtube_config_for_curator(config: CuratorConfig) -> YouTubeProviderConfig:
    scope = str((config.source_metadata or {}).get("operation_scope") or "")

    if scope in {"set-autopilot", "set-autopilot-continuation"}:
        return YouTubeProviderConfig(
            download_timeout_seconds=45,
            min_height=720,
            min_width=1280,
            retries=1,
            search_timeout_seconds=20,
        )

    return YouTubeProviderConfig()


def load_enabled_provider_ids(database_path: Path) -> tuple[str, ...]:
    with database_session(database_path) as connection:
        rows = connection.execute(
            "SELECT id FROM providers WHERE enabled = 1 ORDER BY id"
        ).fetchall()

    return tuple(row["id"] for row in rows)


def should_stop_discovery(
    summary: CuratorSummary,
    ready_before: int,
    config: CuratorConfig,
) -> bool:
    target_delta = max(1, config.target_count)
    ready_delta = max(0, summary.ready_assets - ready_before)
    ready_for_run = max(ready_delta, len(summary.ready_asset_ids))

    return (
        summary.downloads_attempted >= config.max_downloads
        or ready_for_run >= target_delta
    )


def offline_library_summary(
    data_dir: Path | None = None,
    *,
    min_quality_score: float = 0,
    required_tags: tuple[str, ...] = (),
    rejected_tags: tuple[str, ...] = (),
) -> dict[str, object]:
    runtime_paths = ensure_runtime_paths(data_dir)
    config = CuratorConfig(
        min_quality_score=min_quality_score,
        required_tags=required_tags,
        rejected_tags=rejected_tags,
    )

    with database_session(runtime_paths.database) as connection:
        rows = connection.execute(
            """
            SELECT status, COUNT(*) AS count
            FROM assets
            GROUP BY status
            """
        ).fetchall()
        ready_filtered = count_ready_assets(connection, config)

    counts = {row["status"]: int(row["count"]) for row in rows}
    return {
        "ok": True,
        "network_required": False,
        "database": runtime_paths.database,
        "ready_count": counts.get("ready", 0),
        "ready_filtered_count": ready_filtered,
        "duplicate_count": counts.get("duplicate", 0),
        "error_count": counts.get("error", 0),
        "status_counts": counts,
        "filters": {
            "min_quality_score": min_quality_score,
            "required_tags": list(required_tags),
            "rejected_tags": list(rejected_tags),
        },
    }
