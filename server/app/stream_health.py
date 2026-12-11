"""Stream health: is a station's stream actually sending audio?

Used when a listener's browser reports that a stream would not start. The
server checks the stream itself before counting a failure, so one browser
(or one flaky network) can't hide a working station. After
MAX_FAILED_CHECKS failed checks in a row the station is hidden (is_alive=False).
"""

from datetime import datetime, timedelta, timezone

import httpx

from app.models import Station
from app.radio_browser import HEADERS

MAX_FAILED_CHECKS = 3
CHECK_TIMEOUT_SECONDS = 8
# Don't re-check the same station more often than this, however many reports arrive.
RECHECK_AFTER = timedelta(minutes=5)


def stream_is_alive(url: str, timeout: float = CHECK_TIMEOUT_SECONDS) -> bool:
    """True if the URL answers without an error and sends at least one byte."""
    try:
        with httpx.stream(
            "GET", url, headers=HEADERS, timeout=timeout, follow_redirects=True
        ) as resp:
            if resp.status_code >= 400:
                return False
            for chunk in resp.iter_bytes():
                if chunk:
                    return True
            return False
    except (httpx.HTTPError, ValueError):
        # Network errors, timeouts, and malformed URLs all count as "not alive".
        return False


def _as_utc(dt: datetime) -> datetime:
    # SQLite gives datetimes back without a timezone; ours are always UTC.
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def record_check(station: Station, alive: bool, now: datetime) -> None:
    """Apply one health-check result to the station. The caller commits."""
    station.last_checked_at = now
    if alive:
        station.failed_checks = 0
        return
    station.failed_checks = (station.failed_checks or 0) + 1
    if station.failed_checks >= MAX_FAILED_CHECKS:
        station.is_alive = False


def checked_recently(station: Station, now: datetime) -> bool:
    return (
        station.last_checked_at is not None
        and now - _as_utc(station.last_checked_at) < RECHECK_AFTER
    )
