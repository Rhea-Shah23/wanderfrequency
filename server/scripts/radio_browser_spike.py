"""One-off spike: how many Radio Browser stations are usable for Wander Frequency?

Usable = has coordinates, at least one genre tag, and an HTTPS stream.
Run from server/:  .venv/bin/python scripts/radio_browser_spike.py
"""
import sys
from pathlib import Path

# Make `app` importable when this file is run directly as a script.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.radio_browser import fetch_all, has_coords, has_https, has_tags  # noqa: E402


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
