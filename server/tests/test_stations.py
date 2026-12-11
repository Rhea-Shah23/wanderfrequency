"""Tests for GET /api/stations/points.

Uses an isolated in-memory SQLite database — the production
wanderfrequency.db is never touched.

Threading note
--------------
FastAPI's TestClient dispatches requests in a worker thread.  A plain
``create_engine("sqlite://")`` binds each connection to the thread that
created it, so the worker thread sees a *different* connection (and an empty
schema) from the one the fixture used.

The fix is two SQLAlchemy options that must be used together:

* ``connect_args={"check_same_thread": False}`` — tells sqlite3 to allow
  cross-thread access on the same connection object.
* ``poolclass=StaticPool`` — makes the engine reuse a single underlying
  connection for every Session, regardless of which thread calls it.

Together they ensure that ``Base.metadata.create_all`` and all test writes
are visible to Sessions opened inside the dependency override.
"""

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from fastapi.testclient import TestClient

from app.db import Base
from app.main import app, get_db
from app.models import Station


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def make_station(**overrides) -> Station:
    """Return a Station with sensible defaults; caller may override any field."""
    fields = dict(
        source_uuid="test-uuid-001",
        name="Jazz FM Tokyo",
        country="Japan",
        country_code="JP",
        latitude=35.68,
        longitude=139.69,
        stream_url="https://example.com/stream",
        genres=["jazz", "lofi"],
        is_alive=True,
    )
    return Station(**{**fields, **overrides})


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture
def db_engine():
    """In-memory SQLite engine shared across threads via StaticPool."""
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    yield engine
    engine.dispose()


@pytest.fixture
def db_session(db_engine):
    """Session for seeding test data before each request."""
    with Session(db_engine) as session:
        yield session


@pytest.fixture
def client(db_engine, db_session):
    """TestClient with get_db overridden to use the isolated engine.

    A new Session is created per request (inside override_get_db) on the same
    StaticPool engine, so committed fixture data is immediately visible.
    """
    def override_get_db():
        with Session(db_engine) as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------


def test_active_station_appears_with_correct_data(client, db_session):
    """An active station must appear in the response with all six fields."""
    station = make_station()
    db_session.add(station)
    db_session.commit()

    response = client.get("/api/stations/points")

    assert response.status_code == 200
    body = response.json()
    assert "stations" in body
    assert len(body["stations"]) == 1

    point = body["stations"][0]
    assert point["id"] == station.id
    assert point["name"] == "Jazz FM Tokyo"
    assert point["latitude"] == 35.68
    assert point["longitude"] == 139.69
    assert point["country"] == "Japan"
    assert point["genres"] == ["jazz", "lofi"]


def test_inactive_station_is_excluded(client, db_session):
    """A station with is_alive=False must not appear in the response."""
    db_session.add(make_station(source_uuid="alive-001", is_alive=True))
    db_session.add(
        make_station(source_uuid="dead-001", is_alive=False, name="Dead Air")
    )
    db_session.commit()

    response = client.get("/api/stations/points")

    assert response.status_code == 200
    names = [s["name"] for s in response.json()["stations"]]
    assert "Jazz FM Tokyo" in names
    assert "Dead Air" not in names
    assert len(names) == 1


def test_empty_database_returns_200_with_empty_list(client):
    """An empty database must yield HTTP 200 and an empty stations list."""
    response = client.get("/api/stations/points")

    assert response.status_code == 200
    assert response.json() == {"stations": []}


def test_multiple_active_stations_returned_ordered_by_id(client, db_session):
    """Multiple active stations must all appear, ordered by ascending id."""
    db_session.add_all([
        make_station(
            source_uuid="uuid-a", name="Alpha Radio", country="Brazil",
            latitude=-23.5, longitude=-46.6, genres=["samba"],
        ),
        make_station(
            source_uuid="uuid-b", name="Beta FM", country="Germany",
            latitude=52.5, longitude=13.4, genres=["electronic"],
        ),
        make_station(
            source_uuid="uuid-c", name="Gamma Wave", country="Japan",
            latitude=35.68, longitude=139.69, genres=["jazz"],
        ),
    ])
    db_session.commit()

    response = client.get("/api/stations/points")

    assert response.status_code == 200
    stations = response.json()["stations"]
    assert len(stations) == 3

    # Verify deterministic ascending-id order
    ids = [s["id"] for s in stations]
    assert ids == sorted(ids)

    names = [s["name"] for s in stations]
    assert "Alpha Radio" in names
    assert "Beta FM" in names
    assert "Gamma Wave" in names


def test_missing_genres_in_db_normalized_to_empty_list(client, db_session):
    """A stored null genres value (JSON 'null') must normalize to []."""
    db_session.add(make_station(source_uuid="null-genres-001", genres=None))
    db_session.commit()

    response = client.get("/api/stations/points")

    assert response.status_code == 200
    stations = response.json()["stations"]
    assert len(stations) == 1
    assert stations[0]["country"] == "Japan"
    assert stations[0]["genres"] == []


def test_empty_country_and_missing_genres_in_db(client, db_session):
    """Empty country and null genres in the DB must return '' and []."""
    db_session.add(
        make_station(
            source_uuid="empty-country-null-genres-001",
            country="",
            genres=None,
        )
    )
    db_session.commit()

    response = client.get("/api/stations/points")

    assert response.status_code == 200
    stations = response.json()["stations"]
    assert len(stations) == 1
    assert stations[0]["country"] == ""
    assert stations[0]["genres"] == []


class _FakeSession:
    """Minimal Session stub for testing None values blocked by SQLite NOT NULL."""

    def __init__(self, rows: list[Station]) -> None:
        self._rows = rows

    def execute(self, _stmt):
        return self

    def scalars(self):
        return self

    def all(self) -> list[Station]:
        return self._rows


@pytest.mark.parametrize(
    "country, genres, expected_country, expected_genres",
    [
        (None, ["jazz"], "", ["jazz"]),
        ("Japan", None, "Japan", []),
        (None, None, "", []),
    ],
)
def test_null_country_and_genres_normalized(
    country, genres, expected_country, expected_genres
):
    """None values for country and/or genres must normalize to '' and []."""
    station = make_station(id=1, country=country, genres=genres)

    def override_get_db():
        yield _FakeSession([station])

    app.dependency_overrides[get_db] = override_get_db
    try:
        response = TestClient(app).get("/api/stations/points")
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    stations = response.json()["stations"]
    assert len(stations) == 1
    assert stations[0]["country"] == expected_country
    assert stations[0]["genres"] == expected_genres


def test_points_are_gzipped_when_the_browser_accepts_it(client, db_session):
    db_session.add_all([
        make_station(source_uuid=f"gz-{i}", name=f"Gzip Station {i}") for i in range(50)
    ])
    db_session.commit()
    response = client.get("/api/stations/points", headers={"Accept-Encoding": "gzip"})
    assert response.status_code == 200
    assert response.headers["content-encoding"] == "gzip"
    assert len(response.json()["stations"]) == 50
