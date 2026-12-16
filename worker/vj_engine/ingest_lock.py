from __future__ import annotations

import fcntl
from contextlib import contextmanager
from pathlib import Path
from threading import Lock


_lock_registry_guard = Lock()
_process_locks: dict[str, tuple[Lock, int]] = {}


@contextmanager
def asset_ingest_lock(cache_root: Path, asset_id: str):
    lock_root = cache_root / "locks" / "ingest"
    lock_root.mkdir(parents=True, exist_ok=True)
    lock_path = lock_root / f"{asset_id}.lock"

    with process_asset_lock(str(lock_path)):
        with lock_path.open("a+", encoding="utf-8") as handle:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


@contextmanager
def process_asset_lock(lock_key: str):
    with _lock_registry_guard:
        lock, users = _process_locks.get(lock_key, (Lock(), 0))
        _process_locks[lock_key] = (lock, users + 1)

    lock.acquire()
    try:
        yield
    finally:
        lock.release()
        with _lock_registry_guard:
            _, users = _process_locks[lock_key]
            if users == 1:
                del _process_locks[lock_key]
            else:
                _process_locks[lock_key] = (lock, users - 1)
