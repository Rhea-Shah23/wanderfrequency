"""One-off spike: how many Radio Browser stations are usable for Wander Frequency?

Usable = has coordinates, at least one genre tag, and an HTTPS stream.
Run from server/:  .venv/bin/python scripts/radio_browser_spike.py
"""
import time

import httpx

BASE_URL = "https://de1.api.radio-browser.info/json"
HEADERS = {"User-Agent": "WanderFrequency/0.1 (cs222 project)"}


def has_coords(s: dict) -> bool:
    lat, lon = s.get("geo_lat"), s.get("geo_long")
    return lat is not None and lon is not None and not (lat == 0 and lon == 0)


def has_tags(s: dict) -> bool:
    return bool((s.get("tags") or "").strip())


def has_https(s: dict) -> bool:
    return (s.get("url_resolved") or "").startswith("https://")


def fetch_page(limit: int, offset: int, attempts: int = 4) -> list[dict]:
    for attempt in range(attempts):
        try:
            resp = httpx.get(
                f"{BASE_URL}/stations",
                params={"hidebroken": "true", "limit": limit, "offset": offset},
                headers=HEADERS,
                timeout=60,
            )
            resp.raise_for_status()
            return resp.json()
        except httpx.TransportError:
            if attempt == attempts - 1:
                raise
            time.sleep(2 ** attempt)


def fetch_all(page_size: int = 2000) -> list[dict]:
    # The API silently caps unpaginated responses (1000 rows), so page explicitly.
    stations: list[dict] = []
    offset = 0
    while True:
        page = fetch_page(page_size, offset)
        stations.extend(page)
        if len(page) < page_size:
            return stations
        offset += page_size


def main() -> None:
    stations = fetch_all()

    checks = {
        "coordinates": has_coords,
        "genre tags": has_tags,
        "HTTPS stream": has_https,
    }
    total = len(stations)
    print(f"Total stations (hidebroken=true): {total}")
    for label, fn in checks.items():
        n = sum(fn(s) for s in stations)
        print(f"  with {label}: {n} ({n / total:.1%})")

    usable = [s for s in stations if all(fn(s) for fn in checks.values())]
    print(f"Usable (all three): {len(usable)} ({len(usable) / total:.1%})")
    print(f"Distinct countries among usable: {len({s['country'] for s in usable})}")
    print("Proposal threshold: 2,000 usable stations ->",
          "OK" if len(usable) >= 2000 else "BELOW THRESHOLD")


if __name__ == "__main__":
    main()
