from __future__ import annotations

import html
import json
import os
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .curator import offline_library_summary
from .ingest import create_test_video
from .media_tools import resolve_media_tools
from .runtime import RuntimePaths, ensure_runtime_paths
from .sync import (
    HeadlessCuratorOptions,
    LibraryImportOptions,
    import_library_bundle,
    run_headless_curator,
    server_profile,
    sync_status,
)


SECRET_ENV_CONTRACT = (
    {
        "id": "pexels",
        "label": "Pexels video provider",
        "env": "PEXELS_API_KEY",
        "aliases": (),
        "required": False,
    },
    {
        "id": "pixabay",
        "label": "Pixabay video provider",
        "env": "PIXABAY_API_KEY",
        "aliases": ("PEXABAY_API_KEY",),
        "required": False,
    },
    {
        "id": "ai-google",
        "label": "Google AI video provider",
        "env": "GEMINI_API_KEY",
        "aliases": (),
        "required": False,
    },
)


def build_server_status(
    *,
    data_dir: Path | None = None,
    export_dir: Path | None = None,
) -> dict[str, Any]:
    runtime_paths = ensure_runtime_paths(data_dir)
    export_root = export_dir.expanduser().resolve() if export_dir else Path(runtime_paths.root)
    storage = storage_status(runtime_paths, export_root)
    library = offline_library_summary(data_dir)
    sync = sync_status(data_dir)
    secrets = secret_status()
    issues = readiness_issues(storage, library)

    return {
        "ok": not any(issue["level"] == "error" for issue in issues),
        "role": "headless-curator",
        "generated_at": datetime.now(UTC).isoformat(),
        "player_required": False,
        "live_output_required": False,
        "storage": storage,
        "library": library,
        "sync": sync,
        "profile": server_profile(data_dir=data_dir, export_dir=export_root),
        "secrets": secrets,
        "issues": issues,
    }


def write_status_page(report: dict[str, Any], output_path: Path) -> dict[str, Any]:
    target = output_path.expanduser().resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(render_status_page(report), encoding="utf-8")
    target.chmod(0o600)
    return {"ok": True, "output": str(target), "bytes": target.stat().st_size}


def run_server_smoke() -> dict[str, Any]:
    with tempfile.TemporaryDirectory() as temporary_directory:
        root = Path(temporary_directory)
        source_dir = root / "sources"
        server_dir = root / "server-data"
        player_dir = root / "player-data"
        bundle_path = root / "server-library.zip"
        status_path = root / "status" / "index.html"
        source_dir.mkdir()
        tools = resolve_media_tools()

        create_test_video(
            source_dir / "server-techno.mp4",
            pattern="testsrc2",
            duration_seconds=1.6,
            tools=tools,
        )
        create_test_video(
            source_dir / "server-club.mp4",
            pattern="smptebars",
            duration_seconds=1.4,
            tools=tools,
        )
        headless = run_headless_curator(
            HeadlessCuratorOptions(
                data_dir=server_dir,
                style="techno+club",
                target_count=2,
                max_downloads=2,
                providers=("local-folder",),
                local_paths=(source_dir,),
                export_path=bundle_path,
            )
        )
        report = build_server_status(data_dir=server_dir, export_dir=root)
        page = write_status_page(report, status_path)
        imported = import_library_bundle(
            LibraryImportOptions(data_dir=player_dir, bundle_path=bundle_path)
        )
        offline_player = offline_library_summary(player_dir)

        return {
            "ok": bool(
                headless["ok"]
                and report["ok"]
                and page["ok"]
                and imported["imported_count"] >= 2
                and offline_player["ready_count"] >= 2
                and offline_player["network_required"] is False
            ),
            "headless": headless,
            "server_status": report,
            "status_page": page,
            "import": imported,
            "offline_player": offline_player,
        }


def storage_status(runtime_paths: RuntimePaths, export_root: Path) -> dict[str, Any]:
    return {
        "data_dir": runtime_paths.root,
        "database_exists": Path(runtime_paths.database).is_file(),
        "cache_dir_exists": Path(runtime_paths.cache).is_dir(),
        "logs_dir_exists": Path(runtime_paths.logs).is_dir(),
        "temp_dir_exists": Path(runtime_paths.temp).is_dir(),
        "export_dir": str(export_root),
        "export_dir_writable": directory_writable(export_root),
    }


def secret_status() -> list[dict[str, Any]]:
    statuses: list[dict[str, Any]] = []

    for contract in SECRET_ENV_CONTRACT:
        keys = (str(contract["env"]), *tuple(contract["aliases"]))
        configured_key = next((key for key in keys if os.environ.get(key)), None)
        statuses.append(
            {
                "id": contract["id"],
                "label": contract["label"],
                "env": contract["env"],
                "aliases": list(contract["aliases"]),
                "configured": configured_key is not None,
                "configured_env": configured_key,
                "required": contract["required"],
            }
        )

    return statuses


def readiness_issues(
    storage: dict[str, Any],
    library: dict[str, Any],
) -> list[dict[str, str]]:
    issues: list[dict[str, str]] = []

    if not storage["export_dir_writable"]:
        issues.append(
            {
                "id": "export-dir-unwritable",
                "level": "error",
                "message": "Export directory is not writable.",
            }
        )

    if not storage["database_exists"]:
        issues.append(
            {
                "id": "library-database-missing",
                "level": "warn",
                "message": "Library database does not exist yet.",
            }
        )

    if int(library.get("ready_count") or 0) == 0:
        issues.append(
            {
                "id": "library-empty",
                "level": "warn",
                "message": "No ready assets are available for export.",
            }
        )

    return issues


def render_status_page(report: dict[str, Any]) -> str:
    secrets = report.get("secrets", [])
    issues = report.get("issues", [])
    library = report.get("library", {})
    rows = "\n".join(
        f"<tr><td>{escape(item['id'])}</td><td>{escape(item['env'])}</td>"
        f"<td>{escape(', '.join(item['aliases']))}</td>"
        f"<td>{'yes' if item['configured'] else 'no'}</td></tr>"
        for item in secrets
    )
    issue_rows = "\n".join(
        f"<li class=\"{escape(issue['level'])}\">{escape(issue['message'])}</li>"
        for issue in issues
    )
    issue_markup = issue_rows or "<li>OK</li>"
    summary_json = escape(json.dumps(public_summary(report), indent=2, sort_keys=True))

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>VJ Engine Server Status</title>
  <style>
    body {{ background: #101116; color: #f4f6f8; font: 15px sans-serif; }}
    main {{ max-width: 980px; margin: 32px auto; padding: 0 18px; }}
    table {{ border-collapse: collapse; width: 100%; margin: 18px 0; }}
    td, th {{ border-bottom: 1px solid #2a2d32; padding: 10px; text-align: left; }}
    code, pre {{ background: #17191c; border-radius: 8px; padding: 12px; }}
    .error {{ color: #f58e70; }}
    .warn {{ color: #f3c969; }}
  </style>
</head>
<body>
  <main>
    <h1>VJ Engine Server Status</h1>
    <p>Role: {escape(report['role'])}</p>
    <p>Generated: {escape(report['generated_at'])}</p>
    <p>Ready assets: {escape(str(library.get('ready_count', 0)))}</p>
    <h2>Secrets</h2>
    <table>
      <thead><tr><th>Provider</th><th>Env</th><th>Aliases</th><th>Set</th></tr></thead>
      <tbody>{rows}</tbody>
    </table>
    <h2>Issues</h2>
    <ul>{issue_markup}</ul>
    <h2>Summary</h2>
    <pre>{summary_json}</pre>
  </main>
</body>
</html>
"""


def public_summary(report: dict[str, Any]) -> dict[str, Any]:
    return {
        "ok": report["ok"],
        "role": report["role"],
        "player_required": report["player_required"],
        "live_output_required": report["live_output_required"],
        "ready_count": report["library"].get("ready_count", 0),
        "sync_jobs": len(report["sync"].get("sync_jobs", [])),
        "issues": report["issues"],
    }


def directory_writable(path: Path) -> bool:
    try:
        path.mkdir(parents=True, exist_ok=True)
        marker = path / f".vj-write-test-{os.getpid()}"
        marker.write_text("ok", encoding="utf-8")
        marker.unlink(missing_ok=True)
        return True
    except OSError:
        return False


def escape(value: Any) -> str:
    return html.escape(str(value), quote=True)
