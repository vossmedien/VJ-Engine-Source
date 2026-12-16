from __future__ import annotations

from pathlib import Path


def enforce_cache_quota(cache_root: Path, max_bytes: int) -> dict[str, object]:
    downloads_root = cache_root / "downloads"
    files = (
        [path for path in downloads_root.rglob("*") if path.is_file()]
        if downloads_root.exists()
        else []
    )
    total_bytes = sum(path.stat().st_size for path in files)
    deleted_files = 0
    deleted_bytes = 0
    target_bytes = max(0, max_bytes)

    for path in sorted(files, key=lambda item: item.stat().st_mtime):
        if total_bytes <= target_bytes:
            break

        size = path.stat().st_size
        path.unlink(missing_ok=True)
        total_bytes -= size
        deleted_files += 1
        deleted_bytes += size

    if downloads_root.exists():
        remove_empty_dirs(downloads_root)

    return {
        "root": str(downloads_root),
        "max_bytes": max_bytes,
        "remaining_bytes": total_bytes,
        "deleted_files": deleted_files,
        "deleted_bytes": deleted_bytes,
    }


def remove_empty_dirs(root: Path) -> None:
    for directory in sorted(
        [path for path in root.rglob("*") if path.is_dir()],
        key=lambda path: len(path.parts),
        reverse=True,
    ):
        try:
            directory.rmdir()
        except OSError:
            continue
