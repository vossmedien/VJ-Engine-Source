from __future__ import annotations

import signal
from types import FrameType


class WorkerCancelled(RuntimeError):
    pass


def install_cancel_signal_handlers() -> dict[int, signal.Handlers]:
    previous = {}

    for signum in (signal.SIGINT, signal.SIGTERM):
        previous[signum] = signal.getsignal(signum)
        signal.signal(signum, raise_worker_cancelled)

    return previous


def restore_signal_handlers(previous: dict[int, signal.Handlers]) -> None:
    for signum, handler in previous.items():
        signal.signal(signum, handler)


def raise_worker_cancelled(signum: int, _frame: FrameType | None) -> None:
    raise WorkerCancelled(f"Worker cancelled by signal {signum}.")
