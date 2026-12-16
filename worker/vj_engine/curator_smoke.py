from __future__ import annotations

import tempfile
from pathlib import Path

from .curator import CuratorConfig, build_curator, offline_library_summary
from .database import LOCAL_PROVIDER_ID
from .ingest import create_test_video
from .media_tools import resolve_media_tools


def run_curator_smoke() -> dict[str, object]:
    with tempfile.TemporaryDirectory() as temporary_directory:
        root = Path(temporary_directory)
        source_dir = root / "sources"
        data_dir = root / "data"
        source_dir.mkdir()
        tools = resolve_media_tools()
        first = source_dir / "techno-red-a.mp4"
        second = source_dir / "techno-red-b.mp4"
        third = source_dir / "laser-bars.mp4"
        create_test_video(
            first,
            pattern="smptebars",
            duration_seconds=1.2,
            tools=tools,
        )
        create_test_video(
            second,
            pattern="smptebars",
            duration_seconds=1.6,
            tools=tools,
        )
        create_test_video(
            third,
            pattern="testsrc2",
            duration_seconds=1.4,
            tools=tools,
        )

        config = CuratorConfig(
            style="techno+laser",
            target_count=2,
            max_downloads=3,
            per_query_limit=5,
            cache_quota_mb=64,
            provider_ids=(LOCAL_PROVIDER_ID,),
            local_paths=(source_dir,),
        )
        summary = build_curator(config, data_dir).run(data_dir)
        offline = offline_library_summary(data_dir)

        return {
            "ok": True,
            "summary": summary.to_dict(),
            "offline": offline,
        }
