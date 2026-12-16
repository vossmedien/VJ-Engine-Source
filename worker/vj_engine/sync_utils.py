from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path
from typing import Any


SECRET_KEYS = ("api_key", "apikey", "secret", "token", "password")


def sanitize_row(row: sqlite3.Row) -> dict[str, Any]:
    return {key: sanitize_json(row[key]) for key in row.keys()}


def sanitize_json(value: Any) -> Any:
    if isinstance(value, str):
        try:
            return sanitize_value(json.loads(value))
        except json.JSONDecodeError:
            return value

    return sanitize_value(value)


def sanitize_value(value: Any) -> Any:
    if isinstance(value, dict):
        sanitized: dict[str, Any] = {}

        for key, nested in value.items():
            lower_key = str(key).lower()

            if any(secret_key in lower_key for secret_key in SECRET_KEYS):
                sanitized[key] = "[redacted]"
                continue

            if lower_key in {
                "source_path",
                "absolute_path",
                "local_path",
                "path",
                "filename",
            }:
                continue

            if lower_key in {"source_url", "url"} and is_local_file_url(nested):
                sanitized[key] = "[local-file]"
                continue

            sanitized[key] = sanitize_value(nested)

        return sanitized

    if isinstance(value, list):
        return [sanitize_value(item) for item in value]

    if is_local_absolute_path(value):
        return "[local-path]"

    return value


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()

    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)

    return digest.hexdigest()


def assert_safe_bundle_path(bundle_path: str) -> None:
    path = Path(bundle_path)

    if path.is_absolute() or ".." in path.parts:
        raise ValueError(f"Unsafe bundle path: {bundle_path}")


def is_relative_to(path: Path, root: Path) -> bool:
    try:
        path.relative_to(root)
        return True
    except ValueError:
        return False


def row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {key: sanitize_json(row[key]) for key in row.keys()}


def is_local_file_url(value: Any) -> bool:
    return isinstance(value, str) and value.startswith("file:")


def is_local_absolute_path(value: Any) -> bool:
    return isinstance(value, str) and Path(value).is_absolute()
