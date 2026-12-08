"""Nightly import: copy usable Radio Browser stations into the stations table.

Run from server/:  .venv/bin/python -m app.import_stations

Stations are matched on source_uuid, so running it again updates rows in place.
Nothing is ever deleted, because stamps point at stations.
"""
import argparse
import logging
import math
from dataclasses import dataclass

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.db import DATABASE_URL, Base
from app.models import Station
from app.radio_browser import fetch_all, has_coords, has_https, has_tags

logger = logging.getLogger(__name__)


@dataclass
class ImportResult:
    fetched: int = 0
    skipped: int = 0  # failed the usability filters
    duplicates: int = 0  # same source_uuid seen twice, e.g. across two pages
    created: int = 0
    updated: int = 0
    unchanged: int = 0


# Radio Browser tags mix genres with places and filler. A live import (2026-12-08)
# found country names or codes as "genres" on 8,692 of 20,728 stations, and
# "usa", "south-america", "music" and "radio" among the most common tags, which
# would become passport genre stamps. Tags equal to any country name or code in
# the catalog are dropped (see place_tags), plus this explicit list.
NON_GENRE_TAGS = frozenset({
    # regions
    "africa", "america", "asia", "europe", "oceania", "far-east", "middle-east",
    "north-america", "south-america", "central-america", "latin america",
    "latinoamérica", "norteamérica", "américa", "western-europe", "eastern-europe",
    "northern-europe", "southern-europe", "central-europe", "rest-europe", "rest-asia",
    # country spellings the catalog's country field doesn't use
    "usa", "us", "united states", "uk", "united kingdom", "méxico",
    # filler
    "music", "música", "musica", "radio", "fm", "am", "station", "estación", "emisora",
    "online", "internet", "internet radio", "webradio", "web radio", "live",
    "entretenimiento", "local",
})


def normalize_genres(tags: str | None, places: frozenset[str] = frozenset()) -> list[str]:
    """Split Radio Browser's comma-separated tags; lowercase, tidy, de-duplicate.

    Tags in `places` (lowercased country names and codes) or NON_GENRE_TAGS are dropped.
    """
    return [tag for tag in split_tags(tags) if tag not in places and tag not in NON_GENRE_TAGS]


def split_tags(tags: str | None) -> list[str]:
    """Comma-separated tags, lowercased, whitespace-tidied, de-duplicated; nothing dropped."""
    cleaned = (" ".join(tag.split()).lower() for tag in (tags or "").split(","))
    return list(dict.fromkeys(tag for tag in cleaned if tag))


def place_tags(raw_stations: list[dict]) -> frozenset[str]:
    """Every country name and country code in the catalog, lowercased."""
    return frozenset(
        " ".join(str(value).split()).lower()
        for raw in raw_stations
        for value in (raw.get("country"), raw.get("countrycode"))
        if value and str(value).strip()
    )


def valid_coords(raw: dict) -> bool:
    if not has_coords(raw):
        return False
    lat, lon = raw["geo_lat"], raw["geo_long"]
    return (
        math.isfinite(lat) and math.isfinite(lon)
        and -90 <= lat <= 90 and -180 <= lon <= 180
    )


def to_station_fields(raw: dict, places: frozenset[str] = frozenset()) -> dict | None:
    """Map one API entry to Station columns, or None if it isn't usable.

    Usable still means "has at least one tag"; a station whose tags are all
    places or filler is kept (it can be heard and earns a country stamp) with
    an empty genre list.
    """
    source_uuid = (raw.get("stationuuid") or "").strip()
    name = (raw.get("name") or "").strip()
    if not (source_uuid and name and split_tags(raw.get("tags"))):
        return None
    genres = normalize_genres(raw.get("tags"), places)
    if not (valid_coords(raw) and has_tags(raw) and has_https(raw)):
        return None
    return {
        "source_uuid": source_uuid,
        "name": name,
        "country": (raw.get("country") or "").strip(),
        "country_code": (raw.get("countrycode") or "").strip().upper() or None,
        "latitude": float(raw["geo_lat"]),
        "longitude": float(raw["geo_long"]),
        "stream_url": raw["url_resolved"].strip(),
        "genres": genres,
    }


def upsert_stations(session: Session, raw_stations: list[dict]) -> ImportResult:
    """Insert new stations and update changed ones. The caller commits."""
    result = ImportResult(fetched=len(raw_stations))

    places = place_tags(raw_stations)
    incoming: dict[str, dict] = {}
    for raw in raw_stations:
        fields = to_station_fields(raw, places)
        if fields is None:
            result.skipped += 1
            continue
        if fields["source_uuid"] in incoming:
            result.duplicates += 1
        incoming[fields["source_uuid"]] = fields

    existing = {s.source_uuid: s for s in session.scalars(select(Station))}

    for source_uuid, fields in incoming.items():
        station = existing.get(source_uuid)
        if station is None:
            session.add(Station(**fields))
            result.created += 1
            continue
        changes = {k: v for k, v in fields.items() if getattr(station, k) != v}
        if not changes:
            result.unchanged += 1
            continue
        if "stream_url" in changes:
            # Old health-check results describe the old stream.
            station.is_alive = True
            station.failed_checks = 0
            station.last_checked_at = None
        for key, value in changes.items():
            setattr(station, key, value)
        result.updated += 1

    return result


def run_import(database_url: str = DATABASE_URL) -> ImportResult:
    """Download the catalog, then write it in a single transaction."""
    # Fetch everything first: if the download fails, the database isn't touched.
    raw_stations = fetch_all()

    engine = create_engine(database_url)
    try:
        Base.metadata.create_all(engine)
        with Session(engine) as session, session.begin():
            result = upsert_stations(session, raw_stations)
            if result.fetched == result.skipped:
                raise RuntimeError(
                    f"No usable stations among {result.fetched} fetched; "
                    "the API may be broken or its format may have changed."
                )
        return result
    finally:
        engine.dispose()


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Import Radio Browser stations.")
    parser.add_argument(
        "--database-url", default=DATABASE_URL,
        help="SQLAlchemy database URL (default: %(default)s)",
    )
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    result = run_import(args.database_url)
    logger.info(
        "Import done: fetched=%d created=%d updated=%d unchanged=%d skipped=%d duplicates=%d",
        result.fetched, result.created, result.updated,
        result.unchanged, result.skipped, result.duplicates,
    )


if __name__ == "__main__":
    main()
