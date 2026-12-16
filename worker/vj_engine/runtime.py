from __future__ import annotations

import os
import platform
from dataclasses import asdict, dataclass
from pathlib import Path


@dataclass(frozen=True)
class RuntimePaths:
    root: str
    cache: str
    logs: str
    temp: str
    database: str


def workspace_root() -> Path:
    return Path(__file__).resolve().parents[2]


def runtime_root() -> Path:
    configured_root = os.environ.get("VJ_ENGINE_DATA_DIR")

    if configured_root:
        return Path(configured_root).expanduser().resolve()

    return workspace_root() / "data"


def ensure_runtime_paths(root: Path | None = None) -> RuntimePaths:
    base = (root or runtime_root()).resolve()
    paths = RuntimePaths(
        root=str(base),
        cache=str(base / "cache"),
        logs=str(base / "logs"),
        temp=str(base / "temp"),
        database=str(base / "library.sqlite3"),
    )

    for key, runtime_path in asdict(paths).items():
        if key == "database":
            Path(runtime_path).parent.mkdir(parents=True, exist_ok=True)
            continue

        Path(runtime_path).mkdir(parents=True, exist_ok=True)

    return paths


def build_smoke_payload() -> dict[str, object]:
    return {
        "ok": True,
        "app": "vj-engine",
        "process": "python-worker",
        "architecture": platform.machine(),
        "python": platform.python_version(),
        "platform": platform.platform(),
        "paths": asdict(ensure_runtime_paths()),
    }
