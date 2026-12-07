"""Skip providers that are out of quota or overloaded, instead of re-trying them on every line.

In-process state: each API/worker process learns independently, which is fine — the cost of
not sharing is at most one extra failed call per process per cooldown.
"""

import re
import time

_open_until: dict[str, float] = {}

QUOTA_COOLDOWN_S = 60 * 60  # daily/monthly quota exhausted: try again in an hour
BUSY_COOLDOWN_S = 120  # overloaded / per-minute rate limit


def available(provider: str) -> bool:
    return time.monotonic() >= _open_until.get(provider, 0.0)


def record_failure(provider: str, err: Exception) -> None:
    text = str(err)
    if re.search(r"quota|exhausted|insufficient|billing|credits|limit exceeded|402", text, re.I):
        _open_until[provider] = time.monotonic() + QUOTA_COOLDOWN_S
    elif re.search(r"429|503|overloaded|busy|unavailable|rate", text, re.I):
        _open_until[provider] = time.monotonic() + BUSY_COOLDOWN_S


def record_success(provider: str) -> None:
    _open_until.pop(provider, None)


def reset() -> None:
    _open_until.clear()
