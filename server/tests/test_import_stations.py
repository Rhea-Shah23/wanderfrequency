"""Tests for the nightly station import. No network access."""
from datetime import datetime

import httpx
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import import_stations
from app.db import Base
from app.models import Station


def make_raw_station(**overrides) -> dict:
    fields = dict(
        stationuuid="abc-123",
        name="Test FM",
        country="Japan",
        countrycode="JP",
        geo_lat=35.68,
        geo_long=139.69,
        tags="jazz,lofi",
        url_resolved="https://example.com/stream",
    )
    return {**fields, **overrides}


@pytest.fixture
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as s:
        yield s
    engine.dispose()


def run_upsert(session, *raw):
    result = import_stations.upsert_stations(session, list(raw))
    session.commit()
    return result


def only_station(session) -> Station:
    return session.scalars(select(Station)).one()


@pytest.mark.parametrize(
    "tags, expected",
    [
        ("Jazz, LoFi ,jazz", ["jazz", "lofi"]),
        ("  smooth   jazz ,,", ["smooth jazz"]),
        (" , ", []),
        (None, []),
    ],
)
def test_normalize_genres(tags, expected):
    assert import_stations.normalize_genres(tags) == expected


def test_to_station_fields_maps_and_cleans():
    fields = import_stations.to_station_fields(
        make_raw_station(name="  Test FM ", countrycode="jp")
    )
    assert fields == dict(
        source_uuid="abc-123",
        name="Test FM",
        country="Japan",
        country_code="JP",
        latitude=35.68,
        longitude=139.69,
        stream_url="https://example.com/stream",
        genres=["jazz", "lofi"],
    )


@pytest.mark.parametrize(
    "overrides",
    [
        {"stationuuid": ""},
        {"name": "   "},
        {"tags": ",,"},
        {"geo_lat": None},
        {"geo_lat": 91.0},
        {"geo_long": -181.0},
        {"geo_lat": float("nan")},
        {"url_resolved": "http://example.com/stream"},
    ],
)
def test_to_station_fields_rejects_unusable(overrides):
    assert import_stations.to_station_fields(make_raw_station(**overrides)) is None


def test_upsert_creates_then_leaves_unchanged(session):
    first = run_upsert(session, make_raw_station(), make_raw_station(stationuuid="x", tags=""))
    assert (first.fetched, first.created, first.skipped) == (2, 1, 1)
    updated_at = only_station(session).updated_at

    second = run_upsert(session, make_raw_station())
    assert (second.created, second.updated, second.unchanged) == (0, 0, 1)
    assert only_station(session).updated_at == updated_at


def test_upsert_counts_duplicates_and_keeps_the_last(session):
    result = run_upsert(session, make_raw_station(), make_raw_station(name="Newer"))
    assert (result.created, result.duplicates) == (1, 1)
    assert only_station(session).name == "Newer"


@pytest.mark.parametrize(
    "overrides, health_reset",
    [({"name": "Renamed"}, False), ({"url_resolved": "https://example.com/new"}, True)],
)
def test_update_resets_health_only_when_stream_changes(session, overrides, health_reset):
    run_upsert(session, make_raw_station())
    station = only_station(session)
    station.is_alive, station.failed_checks = False, 3
    station.last_checked_at = datetime(2026, 12, 1)
    session.commit()
    station_id = station.id

    result = run_upsert(session, make_raw_station(**overrides))

    station = only_station(session)
    assert result.updated == 1
    assert station.id == station_id
    assert station.is_alive is health_reset
    assert station.failed_checks == (0 if health_reset else 3)
    assert (station.last_checked_at is None) is health_reset


def test_stations_missing_from_a_later_import_are_kept(session):
    run_upsert(session, make_raw_station())
    run_upsert(session, make_raw_station(stationuuid="other"))
    assert len(session.scalars(select(Station)).all()) == 2


@pytest.fixture
def database_url(tmp_path):
    return f"sqlite:///{tmp_path / 'import.db'}"


def stored_names(database_url) -> list[str]:
    engine = create_engine(database_url)
    with Session(engine) as s:
        names = list(s.scalars(select(Station.name)))
    engine.dispose()
    return names


def test_main_creates_tables_and_commits(monkeypatch, database_url):
    monkeypatch.setattr(import_stations, "fetch_all", lambda: [make_raw_station()])
    import_stations.main(["--database-url", database_url])
    assert stored_names(database_url) == ["Test FM"]


@pytest.mark.parametrize("bad_response", [[], [make_raw_station(tags="")]])
def test_run_import_fails_loudly_when_nothing_is_usable(monkeypatch, database_url, bad_response):
    monkeypatch.setattr(import_stations, "fetch_all", lambda: bad_response)
    with pytest.raises(RuntimeError, match="No usable stations"):
        import_stations.run_import(database_url)


def test_failed_download_does_not_touch_the_database(monkeypatch, tmp_path, database_url):
    def failing_fetch():
        raise httpx.ConnectError("connection reset")

    monkeypatch.setattr(import_stations, "fetch_all", failing_fetch)
    with pytest.raises(httpx.ConnectError):
        import_stations.run_import(database_url)
    assert not (tmp_path / "import.db").exists()


# ---------- dropping places and filler from genres ----------
def test_normalize_genres_drops_places_regions_and_filler():
    places = frozenset({"japan", "jp"})
    tags = "Jazz, japan, JP, far-east, Music, radio, lofi"
    assert import_stations.normalize_genres(tags, places) == ["jazz", "lofi"]


def test_place_tags_collects_every_country_name_and_code():
    raws = [make_raw_station(country="Japan", countrycode="JP"),
            make_raw_station(country=" Brazil ", countrycode=None)]
    assert import_stations.place_tags(raws) == {"japan", "jp", "brazil"}


def test_station_with_only_place_tags_is_kept_with_no_genres():
    fields = import_stations.to_station_fields(
        make_raw_station(tags="Germany, de, radio"), frozenset({"germany", "de"})
    )
    assert fields is not None and fields["genres"] == []


def test_a_country_name_is_dropped_even_on_another_countrys_station(session):
    # A US station tagged "germany" (e.g. a German-language show) gets no "germany" genre.
    result = run_upsert(
        session,
        make_raw_station(stationuuid="de1", country="Germany", countrycode="DE"),
        make_raw_station(stationuuid="us1", country="USA", countrycode="US", tags="germany, polka"),
    )
    assert result.created == 2
    us = session.query(Station).filter_by(source_uuid="us1").one()
    assert us.genres == ["polka"]


def test_reimport_replaces_old_place_genres(session):
    run_upsert(session, make_raw_station(tags="jazz"))
    station = session.query(Station).one()
    station.genres = ["jazz", "japan"]  # what an older import stored
    session.flush()
    result = run_upsert(session, make_raw_station(tags="jazz, japan", country="Japan"))
    assert result.updated == 1 and station.genres == ["jazz"]
