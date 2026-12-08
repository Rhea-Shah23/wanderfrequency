"""Integration: Radio Browser import -> database -> GET /api/stations/points.

This is the data path the globe uses. Radio Browser itself is faked (no
network); the importer, models and endpoints are the real code. The database is a SQLite file under pytest's
tmp_path, so nothing is written inside server/.
"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import import_stations
from app.db import get_db
from app.main import app
from app.models import Stamp, Station, User

# The exact GET /api/stations/points response for CATALOG (a golden file).
SHARED_FIXTURE = Path(__file__).resolve().parent / "fixtures" / "stations_points.json"


def raw(uuid: str, **overrides) -> dict:
    """One entry shaped like Radio Browser's /json/stations response."""
    fields = dict(
        stationuuid=uuid,
        name=f"Station {uuid}",
        country="Japan",
        countrycode="jp",
        geo_lat=35.68,
        geo_long=139.69,
        tags="jazz",
        url_resolved=f"https://streams.test/{uuid}",
    )
    return {**fields, **overrides}


CATALOG = [
    raw("tokyo", name="Tokyo Jazz Line", tags="Jazz, Lofi"),
    raw("berlin", name="Spree Techno", country="Germany", countrycode="de",
        geo_lat=52.52, geo_long=13.40, tags="TECHNO,techno , house"),
    raw("lagos", name="Lagos Groove", country="Nigeria", countrycode="ng",
        geo_lat=6.52, geo_long=3.38, tags="afrobeats"),
    # Not usable, so the importer must drop them before they reach the globe:
    raw("no-coords", geo_lat=None, geo_long=None),
    raw("null-island", geo_lat=0.0, geo_long=0.0),
    raw("bad-lat", geo_lat=123.0),
    raw("http-only", url_resolved="http://streams.test/plain"),
    raw("no-tags", tags=" "),
]


@pytest.fixture
def imported(monkeypatch, tmp_path):
    """Run the real import against a fake catalog; return an API client on that DB."""
    database_url = f"sqlite:///{tmp_path / 'pipeline.db'}"
    monkeypatch.setattr(import_stations, "fetch_all", lambda: [dict(s) for s in CATALOG])
    result = import_stations.run_import(database_url)

    engine = create_engine(database_url, connect_args={"check_same_thread": False})

    def override_get_db():
        with Session(engine) as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    yield result, TestClient(app), engine
    app.dependency_overrides.clear()
    engine.dispose()


def by_name(response) -> dict:
    return {s["name"]: s for s in response.json()["stations"]}


def test_only_usable_stations_reach_the_globe(imported):
    result, client, _ = imported
    assert (result.created, result.skipped) == (3, 5)

    response = client.get("/api/stations/points")
    assert response.status_code == 200
    assert set(by_name(response)) == {"Tokyo Jazz Line", "Spree Techno", "Lagos Groove"}


def test_api_response_matches_the_golden_fixture(imported):
    """tests/fixtures/stations_points.json is the response shape globe.js reads.
    If the endpoint's shape changes, this fails: check globe.js still works,
    then regenerate the fixture from the new response."""
    _, client, _ = imported
    assert client.get("/api/stations/points").json() == json.loads(SHARED_FIXTURE.read_text())


def test_each_station_keeps_its_own_location_and_metadata(imported):
    _, client, _ = imported
    stations = by_name(client.get("/api/stations/points"))

    assert stations["Spree Techno"]["latitude"] == 52.52
    assert stations["Spree Techno"]["longitude"] == 13.40
    assert stations["Spree Techno"]["country"] == "Germany"
    assert stations["Lagos Groove"]["latitude"] == 6.52
    assert stations["Lagos Groove"]["country"] == "Nigeria"


def test_genres_arrive_lowercased_and_deduplicated(imported):
    """The passport compares genres; the backend's canonical form is lowercase."""
    _, client, _ = imported
    stations = by_name(client.get("/api/stations/points"))
    assert stations["Tokyo Jazz Line"]["genres"] == ["jazz", "lofi"]
    assert stations["Spree Techno"]["genres"] == ["techno", "house"]


def test_station_hidden_by_health_check_disappears_from_the_globe(imported):
    _, client, engine = imported
    with Session(engine) as session, session.begin():
        session.query(Station).filter_by(source_uuid="lagos").update({"is_alive": False})
    assert "Lagos Groove" not in by_name(client.get("/api/stations/points"))


# The points list stays light (it holds every station); the player fetches the
# stream URL for the one station picked from GET /api/stations/{id}.
# (QA's D1 asked for stream_url in /points; PR #13 chose this design instead.)
def test_each_plotted_station_has_a_stream_url_the_player_can_fetch(imported):
    _, client, _ = imported
    stations = client.get("/api/stations/points").json()["stations"]
    for station in stations:
        detail = client.get(f"/api/stations/{station['id']}")
        assert detail.status_code == 200, station["name"]
        assert detail.json()["stream_url"].startswith("https://"), station["name"]
    tokyo = by_name(client.get("/api/stations/points"))["Tokyo Jazz Line"]
    assert client.get(f"/api/stations/{tokyo['id']}").json()["stream_url"] == "https://streams.test/tokyo"


# ---------------------------------------------------------------------------
# Stamp rules the database enforces underneath the stamps API.
# ---------------------------------------------------------------------------


def test_one_listen_can_back_both_a_country_and_a_genre_stamp(imported):
    _, _, engine = imported
    with Session(engine) as session:
        station = session.query(Station).filter_by(source_uuid="tokyo").one()
        user = User(email="a@example.test", password_hash="x")
        session.add(user)
        session.flush()
        session.add_all([
            Stamp(user_id=user.id, kind="country", value=station.country, station_id=station.id),
            Stamp(user_id=user.id, kind="genre", value=station.genres[0], station_id=station.id),
        ])
        session.commit()
        assert {(s.kind, s.value) for s in user.stamps} == {("country", "Japan"), ("genre", "jazz")}


def test_a_second_station_cannot_earn_the_same_genre_twice(imported):
    _, _, engine = imported
    with Session(engine) as session:
        tokyo = session.query(Station).filter_by(source_uuid="tokyo").one()
        user = User(email="a@example.test", password_hash="x")
        session.add(user)
        session.flush()
        session.add(Stamp(user_id=user.id, kind="genre", value="jazz", station_id=tokyo.id))
        session.commit()
        session.add(Stamp(user_id=user.id, kind="genre", value="jazz", station_id=None))
        with pytest.raises(IntegrityError):
            session.commit()


# The full loop over imported data: listen, earn, get a suggestion.
# ---------------------------------------------------------------------------


def test_stamps_api_requires_login(imported):
    _, client, _ = imported
    assert client.get("/api/stamps").status_code == 401


def test_listen_earn_and_get_next_station_over_imported_data(imported, monkeypatch):
    from app import auth
    monkeypatch.setattr(auth, "PBKDF2_ITERATIONS", 1_000)
    _, client, _ = imported
    tokyo = by_name(client.get("/api/stations/points"))["Tokyo Jazz Line"]

    assert client.post("/api/auth/signup", json={"email": "q@example.test", "password": "pipeline-pass"}).status_code == 201
    earned = client.post("/api/stamps", json={"station_id": tokyo["id"]}).json()["new_stamps"]
    assert {(s["kind"], s["value"]) for s in earned} == {("country", "Japan"), ("genre", "jazz"), ("genre", "lofi")}

    nxt = client.get("/api/recommend", params=[("station_id", tokyo["id"]), ("played", tokyo["id"])])
    assert nxt.status_code == 200
    assert nxt.json()["country"] in {"Germany", "Nigeria"}
