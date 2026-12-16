from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

from .analysis import analyze_library, run_analysis_smoke, summary_payload
from .curator import (
    CuratorConfig,
    build_curator,
    offline_library_summary,
)
from .curator_smoke import run_curator_smoke
from .database import (
    LOCAL_PROVIDER_ID,
    PEXELS_PROVIDER_ID,
    PIXABAY_PROVIDER_ID,
    YOUTUBE_PROVIDER_ID,
)
from .discovery_audit import (
    LiveDiscoveryAuditOptions,
    StoredDiscoveryAuditOptions,
    live_discovery_audit_report,
    run_discovery_audit_smoke,
    stored_discovery_audit_report,
)
from .ingest import (
    IngestOptions,
    ingest_files,
    migrate_library,
    results_payload,
    run_ingest_smoke,
)
from .media_tools import media_tools_payload
from .party_quality import audit_party_quality
from .provider_readiness import (
    DEFAULT_READINESS_QUERY,
    ProviderReadinessOptions,
    provider_readiness_report,
    run_provider_readiness_smoke,
)
from .providers.youtube import (
    YouTubeProvider,
    add_provider_blocklist_entry,
    download_payload,
    provider_blocklist_from_database,
    youtube_provider_smoke,
)
from .runtime import build_smoke_payload
from .server_ops import build_server_status, run_server_smoke, write_status_page
from .server_service import (
    ServerServiceConfig,
    create_server_runtime,
    read_or_create_server_token,
)
from .server_transport_smoke import run_server_transport_smoke
from .stock_ingest_smoke import (
    StockIngestSmokeOptions,
    live_stock_ingest_smoke_report,
)
from .sync import (
    HeadlessCuratorOptions,
    LibraryExportOptions,
    LibraryImportOptions,
    export_library_bundle,
    import_library_bundle,
    run_headless_curator,
    run_headless_smoke,
    server_profile,
    sync_status,
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="vj-engine-worker")
    parser.add_argument("--smoke", action="store_true", help="Run startup smoke check")
    parser.add_argument(
        "--ingest-smoke",
        action="store_true",
        help="Run a synthetic ingest smoke check",
    )
    parser.add_argument(
        "--curator-smoke",
        action="store_true",
        help="Run a synthetic autonomous curator smoke check",
    )
    parser.add_argument(
        "--analysis-smoke",
        action="store_true",
        help="Run a synthetic semantic analysis smoke check",
    )
    parser.add_argument(
        "--discovery-audit-smoke",
        action="store_true",
        help="Run a synthetic discovery exclusion audit smoke check",
    )
    parser.add_argument(
        "--provider-readiness-smoke",
        action="store_true",
        help="Run a secret-safe provider readiness smoke check",
    )
    parser.add_argument(
        "--headless-smoke",
        action="store_true",
        help="Run a headless curator, bundle sync, and offline player smoke check",
    )
    parser.add_argument(
        "--server-smoke",
        action="store_true",
        help="Run server readiness, status page, export, and import smoke check",
    )
    subparsers = parser.add_subparsers(dest="command")

    migrate_parser = subparsers.add_parser(
        "migrate", help="Create or upgrade library DB"
    )
    migrate_parser.add_argument("--data-dir", type=Path, default=None)

    tools_parser = subparsers.add_parser("tools", help="Inspect media toolchain")
    tools_parser.add_argument("--json", action="store_true")

    ingest_parser = subparsers.add_parser("ingest", help="Ingest local media files")
    ingest_parser.add_argument("paths", nargs="+", type=Path)
    ingest_parser.add_argument("--data-dir", type=Path, default=None)
    ingest_parser.add_argument("--no-transcode", action="store_true")
    ingest_parser.add_argument("--no-scene-detection", action="store_true")
    ingest_parser.add_argument("--no-analysis", action="store_true")
    ingest_parser.add_argument("--provider", default=LOCAL_PROVIDER_ID)
    ingest_parser.add_argument("--source-url", default=None)
    ingest_parser.add_argument("--source-metadata-json", default=None)
    ingest_parser.add_argument("--json", action="store_true")

    analysis_parser = subparsers.add_parser(
        "analysis",
        help="Analyze cached library assets",
    )
    analysis_subparsers = analysis_parser.add_subparsers(dest="analysis_command")

    analysis_run_parser = analysis_subparsers.add_parser(
        "run",
        help="Run local quality and semantic heuristics",
    )
    analysis_run_parser.add_argument("--data-dir", type=Path, default=None)
    analysis_run_parser.add_argument("--limit", type=int, default=0)
    analysis_run_parser.add_argument("--force", action="store_true")

    analysis_summary_parser = analysis_subparsers.add_parser(
        "summary",
        help="Read filtered library analysis state",
    )
    analysis_summary_parser.add_argument("--data-dir", type=Path, default=None)
    analysis_summary_parser.add_argument("--min-quality-score", type=float, default=0)
    analysis_summary_parser.add_argument("--require-tag", action="append", default=[])
    analysis_summary_parser.add_argument("--reject-tag", action="append", default=[])

    youtube_parser = subparsers.add_parser("youtube", help="Use the YouTube provider")
    youtube_subparsers = youtube_parser.add_subparsers(dest="youtube_command")

    youtube_subparsers.add_parser("smoke", help="Verify yt-dlp and provider basics")

    youtube_plan_parser = youtube_subparsers.add_parser(
        "plan", help="Plan search queries"
    )
    youtube_plan_parser.add_argument("--style", default="techno")

    youtube_search_parser = youtube_subparsers.add_parser(
        "search", help="Search YouTube"
    )
    youtube_search_parser.add_argument("query")
    youtube_search_parser.add_argument("--limit", type=int, default=8)
    youtube_search_parser.add_argument("--data-dir", type=Path, default=None)

    youtube_probe_parser = youtube_subparsers.add_parser(
        "probe", help="Probe a YouTube URL"
    )
    youtube_probe_parser.add_argument("url")
    youtube_probe_parser.add_argument("--data-dir", type=Path, default=None)

    youtube_download_parser = youtube_subparsers.add_parser(
        "download",
        help="Download a YouTube URL into quarantine and ingest it",
    )
    youtube_download_parser.add_argument("url")
    youtube_download_parser.add_argument("--data-dir", type=Path, default=None)
    youtube_download_parser.add_argument("--download-only", action="store_true")

    youtube_block_parser = youtube_subparsers.add_parser(
        "block", help="Add blocklist entry"
    )
    youtube_block_parser.add_argument(
        "--kind",
        required=True,
        choices=["video_id", "channel_id", "channel", "keyword"],
    )
    youtube_block_parser.add_argument("--value", required=True)
    youtube_block_parser.add_argument("--reason", default=None)
    youtube_block_parser.add_argument("--data-dir", type=Path, default=None)

    providers_parser = subparsers.add_parser("providers", help="Inspect providers")
    providers_subparsers = providers_parser.add_subparsers(dest="providers_command")

    providers_readiness_parser = providers_subparsers.add_parser(
        "readiness",
        help="Read secret-safe provider readiness",
    )
    providers_readiness_parser.add_argument("--live", action="store_true")
    providers_readiness_parser.add_argument(
        "--query",
        default=DEFAULT_READINESS_QUERY,
    )
    providers_readiness_parser.add_argument("--limit", type=int, default=3)

    providers_discovery_audit_parser = providers_subparsers.add_parser(
        "discovery-audit",
        help="Audit live provider candidates against discovery exclusion rules",
    )
    providers_discovery_audit_parser.add_argument("--live", action="store_true")
    providers_discovery_audit_parser.add_argument(
        "--query",
        default=DEFAULT_READINESS_QUERY,
    )
    providers_discovery_audit_parser.add_argument("--limit", type=int, default=5)
    providers_discovery_audit_parser.add_argument("--page", type=int, default=1)
    providers_discovery_audit_parser.add_argument("--data-dir", type=Path, default=None)
    providers_discovery_audit_parser.add_argument(
        "--report-json", type=Path, default=None
    )
    providers_discovery_audit_parser.add_argument(
        "--provider", action="append", default=[]
    )

    providers_stored_audit_parser = providers_subparsers.add_parser(
        "stored-audit",
        help="Re-audit stored positive and negative candidates with current rules",
    )
    providers_stored_audit_parser.add_argument("--data-dir", type=Path, default=None)
    providers_stored_audit_parser.add_argument("--apply", action="store_true")
    providers_stored_audit_parser.add_argument("--sample-limit", type=int, default=50)
    providers_stored_audit_parser.add_argument("--report-json", type=Path, default=None)
    providers_stored_audit_parser.add_argument(
        "--style",
        default="techno,crowd,dancer,rave,retro,footage",
    )

    providers_stock_ingest_parser = providers_subparsers.add_parser(
        "stock-ingest-smoke",
        help="Run a bounded live stock-provider download and ingest smoke",
    )
    providers_stock_ingest_parser.add_argument("--data-dir", type=Path, default=None)
    providers_stock_ingest_parser.add_argument(
        "--style",
        default="real dance floor crowd party footage",
    )
    providers_stock_ingest_parser.add_argument("--target-count", type=int, default=1)
    providers_stock_ingest_parser.add_argument("--max-downloads", type=int, default=3)
    providers_stock_ingest_parser.add_argument("--per-query-limit", type=int, default=8)
    providers_stock_ingest_parser.add_argument(
        "--min-candidate-duration-seconds",
        type=float,
        default=5,
    )
    providers_stock_ingest_parser.add_argument(
        "--max-candidate-duration-seconds",
        type=float,
        default=180,
    )
    providers_stock_ingest_parser.add_argument(
        "--provider", action="append", default=[]
    )

    curator_parser = subparsers.add_parser("curator", help="Run autonomous discovery")
    curator_subparsers = curator_parser.add_subparsers(dest="curator_command")

    curator_run_parser = curator_subparsers.add_parser(
        "run", help="Fill the local library"
    )
    curator_run_parser.add_argument("--data-dir", type=Path, default=None)
    curator_run_parser.add_argument("--style", default="techno")
    curator_run_parser.add_argument("--target-count", type=int, default=8)
    curator_run_parser.add_argument("--max-downloads", type=int, default=4)
    curator_run_parser.add_argument("--per-query-limit", type=int, default=5)
    curator_run_parser.add_argument("--cache-quota-mb", type=int, default=1024)
    curator_run_parser.add_argument(
        "--min-candidate-duration-seconds",
        type=float,
        default=1.0,
    )
    curator_run_parser.add_argument(
        "--max-candidate-duration-seconds",
        type=float,
        default=420.0,
    )
    curator_run_parser.add_argument("--provider", action="append", default=[])
    curator_run_parser.add_argument(
        "--local-path", action="append", type=Path, default=[]
    )
    curator_run_parser.add_argument("--min-quality-score", type=float, default=0)
    curator_run_parser.add_argument("--require-tag", action="append", default=[])
    curator_run_parser.add_argument("--reject-tag", action="append", default=[])
    curator_run_parser.add_argument("--source-metadata-json", default=None)

    curator_summary_parser = curator_subparsers.add_parser(
        "offline-summary",
        help="Read cached library state without network access",
    )
    curator_summary_parser.add_argument("--data-dir", type=Path, default=None)
    curator_summary_parser.add_argument("--min-quality-score", type=float, default=0)
    curator_summary_parser.add_argument("--require-tag", action="append", default=[])
    curator_summary_parser.add_argument("--reject-tag", action="append", default=[])

    curator_audit_parser = curator_subparsers.add_parser(
        "audit-quality",
        help="Audit ready assets against party quality gates",
    )
    curator_audit_parser.add_argument("--data-dir", type=Path, default=None)
    curator_audit_parser.add_argument("--apply", action="store_true")

    sync_parser = subparsers.add_parser(
        "sync", help="Export and import library bundles"
    )
    sync_subparsers = sync_parser.add_subparsers(dest="sync_command")

    sync_export_parser = sync_subparsers.add_parser(
        "export",
        help="Export ready assets into a portable bundle",
    )
    sync_export_parser.add_argument("--data-dir", type=Path, default=None)
    sync_export_parser.add_argument("--output", required=True, type=Path)
    sync_export_parser.add_argument("--min-quality-score", type=float, default=0)
    sync_export_parser.add_argument("--require-tag", action="append", default=[])
    sync_export_parser.add_argument("--reject-tag", action="append", default=[])
    sync_export_parser.add_argument("--updated-after", default=None)
    sync_export_parser.add_argument("--limit", type=int, default=0)
    sync_export_parser.add_argument("--abort-after-assets", type=int, default=None)

    sync_import_parser = sync_subparsers.add_parser(
        "import",
        help="Import a prepared bundle into a local player library",
    )
    sync_import_parser.add_argument("bundle", type=Path)
    sync_import_parser.add_argument("--data-dir", type=Path, default=None)
    sync_import_parser.add_argument("--abort-after-assets", type=int, default=None)

    sync_status_parser = sync_subparsers.add_parser(
        "status",
        help="Read headless curator and sync job status",
    )
    sync_status_parser.add_argument("--data-dir", type=Path, default=None)

    sync_profile_parser = sync_subparsers.add_parser(
        "profile",
        help="Print a server-safe headless curator profile",
    )
    sync_profile_parser.add_argument("--data-dir", type=Path, default=None)
    sync_profile_parser.add_argument("--export-dir", type=Path, default=None)

    sync_server_status_parser = sync_subparsers.add_parser(
        "server-status",
        help="Read secret-free server readiness status",
    )
    sync_server_status_parser.add_argument("--data-dir", type=Path, default=None)
    sync_server_status_parser.add_argument("--export-dir", type=Path, default=None)

    sync_status_page_parser = sync_subparsers.add_parser(
        "status-page",
        help="Write a secret-free HTML server status page",
    )
    sync_status_page_parser.add_argument("--data-dir", type=Path, default=None)
    sync_status_page_parser.add_argument("--export-dir", type=Path, default=None)
    sync_status_page_parser.add_argument("--output", required=True, type=Path)

    headless_parser = subparsers.add_parser("headless", help="Run server-side curation")
    headless_subparsers = headless_parser.add_subparsers(dest="headless_command")

    headless_run_parser = headless_subparsers.add_parser(
        "run",
        help="Run curator without a live player and optionally export a bundle",
    )
    headless_run_parser.add_argument("--data-dir", type=Path, default=None)
    headless_run_parser.add_argument("--style", default="techno")
    headless_run_parser.add_argument("--target-count", type=int, default=4)
    headless_run_parser.add_argument("--max-downloads", type=int, default=4)
    headless_run_parser.add_argument("--per-query-limit", type=int, default=5)
    headless_run_parser.add_argument("--cache-quota-mb", type=int, default=1024)
    headless_run_parser.add_argument("--provider", action="append", default=[])
    headless_run_parser.add_argument(
        "--local-path", action="append", type=Path, default=[]
    )
    headless_run_parser.add_argument("--export", type=Path, default=None)

    server_parser = subparsers.add_parser(
        "server", help="Run headless server transport"
    )
    server_subparsers = server_parser.add_subparsers(dest="server_command")
    server_serve_parser = server_subparsers.add_parser(
        "serve",
        help="Serve authenticated jobs, uploads, sync bundles, and status",
    )
    server_serve_parser.add_argument("--data-dir", type=Path, default=None)
    server_serve_parser.add_argument("--export-dir", type=Path, default=None)
    server_serve_parser.add_argument("--token-file", type=Path, default=None)
    server_serve_parser.add_argument("--host", default="127.0.0.1")
    server_serve_parser.add_argument("--port", type=int, default=5190)
    server_serve_parser.add_argument("--max-upload-mb", type=int, default=2048)
    server_serve_parser.add_argument("--allow-network", action="store_true")
    server_serve_parser.add_argument(
        "--enable-ai-worker",
        action="store_true",
        help="Enable the bundled Google AI video worker",
    )
    server_smoke_parser = server_subparsers.add_parser(
        "smoke",
        help="Run authenticated upload, ingest, sync, backup, and cleanup smoke",
    )
    server_smoke_parser.add_argument("--report-json", type=Path, default=None)
    args = parser.parse_args(argv)

    if args.smoke:
        print(json.dumps(build_smoke_payload(), indent=2, sort_keys=True))
        return 0

    if args.ingest_smoke:
        print(json.dumps(run_ingest_smoke(), indent=2, sort_keys=True))
        return 0

    if args.curator_smoke:
        print(json.dumps(run_curator_smoke(), indent=2, sort_keys=True))
        return 0

    if args.analysis_smoke:
        print(json.dumps(run_analysis_smoke(), indent=2, sort_keys=True))
        return 0

    if args.discovery_audit_smoke:
        print(json.dumps(run_discovery_audit_smoke(), indent=2, sort_keys=True))
        return 0

    if args.provider_readiness_smoke:
        print(json.dumps(run_provider_readiness_smoke(), indent=2, sort_keys=True))
        return 0

    if args.headless_smoke:
        print(json.dumps(run_headless_smoke(), indent=2, sort_keys=True))
        return 0

    if args.server_smoke:
        print(json.dumps(run_server_smoke(), indent=2, sort_keys=True))
        return 0

    if args.command == "migrate":
        print(json.dumps(migrate_library(args.data_dir), indent=2, sort_keys=True))
        return 0

    if args.command == "tools":
        payload = media_tools_payload()
        print(json.dumps(payload, indent=2, sort_keys=True))
        return 0

    if args.command == "ingest":
        results = ingest_files(
            args.paths,
            IngestOptions(
                data_dir=args.data_dir,
                transcode=not args.no_transcode,
                scene_detection=not args.no_scene_detection,
                analyze=not args.no_analysis,
                provider_id=args.provider,
                source_url=args.source_url,
                source_metadata=parse_source_metadata(args.source_metadata_json),
            ),
        )
        payload = results_payload(results)
        print(json.dumps(payload, indent=2, sort_keys=True))
        return 0

    if args.command == "analysis":
        if args.analysis_command == "run":
            summary = analyze_library(
                args.data_dir,
                limit=args.limit or None,
                force=args.force,
            )
            print(json.dumps(summary_payload(summary), indent=2, sort_keys=True))
            return 0

        if args.analysis_command == "summary":
            print(
                json.dumps(
                    offline_library_summary(
                        args.data_dir,
                        min_quality_score=max(0, args.min_quality_score),
                        required_tags=tuple(args.require_tag),
                        rejected_tags=tuple(args.reject_tag),
                    ),
                    indent=2,
                    sort_keys=True,
                )
            )
            return 0

    if args.command == "youtube":
        if args.youtube_command == "smoke":
            print(json.dumps(youtube_provider_smoke(), indent=2, sort_keys=True))
            return 0

        if args.youtube_command == "plan":
            provider = YouTubeProvider()
            print(
                json.dumps(provider.plan_queries(args.style), indent=2, sort_keys=True)
            )
            return 0

        data_dir = getattr(args, "data_dir", None)
        runtime_paths = migrate_library(data_dir)
        blocklist = provider_blocklist_from_database(Path(runtime_paths["database"]))
        provider = YouTubeProvider(blocklist=blocklist)

        if args.youtube_command == "search":
            candidates = provider.search(args.query, args.limit)
            print(
                json.dumps(
                    [candidate.to_dict() for candidate in candidates],
                    indent=2,
                    sort_keys=True,
                )
            )
            return 0

        if args.youtube_command == "probe":
            print(
                json.dumps(provider.probe(args.url).to_dict(), indent=2, sort_keys=True)
            )
            return 0

        if args.youtube_command == "download":
            if args.download_only:
                download = provider.download_to_quarantine(args.url, data_dir)
                print(json.dumps(download.to_dict(), indent=2, sort_keys=True))
                return 0

            download, ingest_result = provider.download_and_ingest(args.url, data_dir)
            print(
                json.dumps(
                    download_payload(download, ingest_result),
                    indent=2,
                    sort_keys=True,
                )
            )
            return 0

        if args.youtube_command == "block":
            entry = add_provider_blocklist_entry(
                Path(runtime_paths["database"]),
                kind=args.kind,
                value=args.value,
                reason=args.reason,
            )
            print(json.dumps(entry, indent=2, sort_keys=True))
            return 0

    if args.command == "providers":
        if args.providers_command == "readiness":
            report = provider_readiness_report(
                ProviderReadinessOptions(
                    live=args.live,
                    query=args.query,
                    limit=max(1, args.limit),
                )
            )
            print(
                json.dumps(
                    report,
                    indent=2,
                    sort_keys=True,
                )
            )
            return 0 if report.get("ok") else 1

        if args.providers_command == "discovery-audit":
            if not args.live:
                print(json.dumps(run_discovery_audit_smoke(), indent=2, sort_keys=True))
                return 0

            provider_ids = tuple(args.provider) or (
                YOUTUBE_PROVIDER_ID,
                PEXELS_PROVIDER_ID,
                PIXABAY_PROVIDER_ID,
            )
            report = live_discovery_audit_report(
                args.data_dir,
                LiveDiscoveryAuditOptions(
                    query=args.query,
                    limit=max(1, args.limit),
                    page=max(1, min(args.page, 100)),
                    provider_ids=provider_ids,
                ),
            )
            if args.report_json:
                write_json_report(args.report_json, report)
            print(
                json.dumps(
                    report,
                    indent=2,
                    sort_keys=True,
                )
            )
            return 0 if report.get("ok") else 1

        if args.providers_command == "stock-ingest-smoke":
            provider_ids = tuple(args.provider) or (
                PEXELS_PROVIDER_ID,
                PIXABAY_PROVIDER_ID,
            )
            report = live_stock_ingest_smoke_report(
                args.data_dir,
                StockIngestSmokeOptions(
                    style=args.style,
                    target_count=max(1, args.target_count),
                    max_downloads=max(1, args.max_downloads),
                    per_query_limit=max(1, args.per_query_limit),
                    min_candidate_duration_seconds=max(
                        0,
                        args.min_candidate_duration_seconds,
                    ),
                    max_candidate_duration_seconds=max(
                        0,
                        args.max_candidate_duration_seconds,
                    ),
                    provider_ids=provider_ids,
                ),
            )
            print(
                json.dumps(
                    report,
                    indent=2,
                    sort_keys=True,
                )
            )
            return 0 if report.get("ok") else 1

        if args.providers_command == "stored-audit":
            report = stored_discovery_audit_report(
                args.data_dir,
                StoredDiscoveryAuditOptions(
                    style=args.style,
                    apply=args.apply,
                    sample_limit=max(1, args.sample_limit),
                ),
            )
            if args.report_json:
                write_json_report(args.report_json, report)
            print(json.dumps(report, indent=2, sort_keys=True))
            return 0 if report.get("ok") else 1

    if args.command == "curator":
        if args.curator_command == "run":
            config = CuratorConfig(
                style=args.style,
                target_count=max(1, args.target_count),
                max_downloads=max(1, args.max_downloads),
                per_query_limit=max(1, args.per_query_limit),
                cache_quota_mb=max(0, args.cache_quota_mb),
                min_candidate_duration_seconds=max(
                    0,
                    args.min_candidate_duration_seconds,
                ),
                max_candidate_duration_seconds=max(
                    0,
                    args.max_candidate_duration_seconds,
                ),
                provider_ids=tuple(args.provider),
                local_paths=tuple(args.local_path),
                min_quality_score=max(0, args.min_quality_score),
                required_tags=tuple(args.require_tag),
                rejected_tags=tuple(args.reject_tag),
                source_metadata=parse_source_metadata(args.source_metadata_json),
            )
            summary = build_curator(config, args.data_dir).run(args.data_dir)
            print(json.dumps(summary.to_dict(), indent=2, sort_keys=True))
            return 0

        if args.curator_command == "offline-summary":
            print(
                json.dumps(
                    offline_library_summary(
                        args.data_dir,
                        min_quality_score=max(0, args.min_quality_score),
                        required_tags=tuple(args.require_tag),
                        rejected_tags=tuple(args.reject_tag),
                    ),
                    indent=2,
                    sort_keys=True,
                )
            )
            return 0

        if args.curator_command == "audit-quality":
            print(
                json.dumps(
                    audit_party_quality(args.data_dir, apply=args.apply),
                    indent=2,
                    sort_keys=True,
                )
            )
            return 0

    if args.command == "sync":
        if args.sync_command == "export":
            summary = export_library_bundle(
                LibraryExportOptions(
                    data_dir=args.data_dir,
                    output_path=args.output,
                    min_quality_score=max(0, args.min_quality_score),
                    required_tags=tuple(args.require_tag),
                    rejected_tags=tuple(args.reject_tag),
                    updated_after=args.updated_after,
                    limit=args.limit or None,
                    abort_after_assets=args.abort_after_assets,
                )
            )
            print(json.dumps(summary, indent=2, sort_keys=True))
            return 0

        if args.sync_command == "import":
            summary = import_library_bundle(
                LibraryImportOptions(
                    data_dir=args.data_dir,
                    bundle_path=args.bundle,
                    abort_after_assets=args.abort_after_assets,
                )
            )
            print(json.dumps(summary, indent=2, sort_keys=True))
            return 0

        if args.sync_command == "status":
            print(json.dumps(sync_status(args.data_dir), indent=2, sort_keys=True))
            return 0

        if args.sync_command == "profile":
            print(
                json.dumps(
                    server_profile(data_dir=args.data_dir, export_dir=args.export_dir),
                    indent=2,
                    sort_keys=True,
                )
            )
            return 0

        if args.sync_command == "server-status":
            print(
                json.dumps(
                    build_server_status(
                        data_dir=args.data_dir,
                        export_dir=args.export_dir,
                    ),
                    indent=2,
                    sort_keys=True,
                )
            )
            return 0

        if args.sync_command == "status-page":
            report = build_server_status(
                data_dir=args.data_dir,
                export_dir=args.export_dir,
            )
            page = write_status_page(report, args.output)
            print(
                json.dumps(
                    {"ok": report["ok"] and page["ok"], "page": page, "status": report},
                    indent=2,
                    sort_keys=True,
                )
            )
            return 0

    if args.command == "headless":
        if args.headless_command == "run":
            summary = run_headless_curator(
                HeadlessCuratorOptions(
                    data_dir=args.data_dir,
                    style=args.style,
                    target_count=max(1, args.target_count),
                    max_downloads=max(1, args.max_downloads),
                    per_query_limit=max(1, args.per_query_limit),
                    cache_quota_mb=max(0, args.cache_quota_mb),
                    providers=tuple(args.provider or [LOCAL_PROVIDER_ID]),
                    local_paths=tuple(args.local_path),
                    export_path=args.export,
                )
            )
            print(json.dumps(summary, indent=2, sort_keys=True))
            return 0

    if args.command == "server" and args.server_command == "smoke":
        report = run_server_transport_smoke()
        if args.report_json:
            write_json_report(args.report_json, report)
        print(json.dumps(report, indent=2, sort_keys=True))
        return 0 if report.get("ok") else 1

    if args.command == "server" and args.server_command == "serve":
        if (
            args.host not in {"127.0.0.1", "::1", "localhost"}
            and not args.allow_network
        ):
            parser.error("--allow-network is required for non-loopback server binding")
        data_dir = (args.data_dir or Path.cwd() / "data").expanduser().resolve()
        export_dir = (
            (args.export_dir or data_dir / "exports" / "server").expanduser().resolve()
        )
        token_file = (
            (args.token_file or data_dir / "server-token").expanduser().resolve()
        )
        token = read_or_create_server_token(token_file)
        ai_worker_command = None
        if args.enable_ai_worker:
            node_executable = shutil.which("node")
            worker_script = (
                Path(__file__).resolve().parents[2]
                / "scripts"
                / "server-ai-video-worker.mjs"
            )
            google_module = (
                Path(__file__).resolve().parents[2]
                / "dist-electron"
                / "googleAiVideo.js"
            )
            if not node_executable:
                parser.error("node is required for --enable-ai-worker")
            if not worker_script.is_file() or not google_module.is_file():
                parser.error("run pnpm build:electron before --enable-ai-worker")
            ai_worker_command = (node_executable, str(worker_script))
        runtime = create_server_runtime(
            ServerServiceConfig(
                data_dir=data_dir,
                export_dir=export_dir,
                token=token,
                host=args.host,
                port=args.port,
                max_upload_bytes=max(1, args.max_upload_mb) * 1024 * 1024,
                ai_worker_command=ai_worker_command,
            )
        )
        print(
            json.dumps(
                {
                    "ok": True,
                    "baseUrl": runtime.base_url,
                    "host": runtime.address[0],
                    "port": runtime.address[1],
                    "tokenFile": str(token_file),
                    "aiWorkerConfigured": bool(ai_worker_command),
                },
                indent=2,
                sort_keys=True,
            ),
            flush=True,
        )
        try:
            runtime.serve_forever()
        except KeyboardInterrupt:
            pass
        return 0

    parser.print_help()
    return 0


def write_json_report(path: Path, report: dict[str, object]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        f"{json.dumps(report, indent=2, sort_keys=True)}\n",
        encoding="utf-8",
    )
    path.chmod(0o600)


def parse_source_metadata(raw: str | None) -> dict[str, object] | None:
    if not raw:
        return None

    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return None

    return payload if isinstance(payload, dict) else None


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
