import random

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import auth
from app.db import Base, get_db
from app.main import app
from app.models import Station
from app.recommend import Candidate, Owned, score, suggest

# --- pure function: suggest() ------------------------------------------------

COUNTRIES = ["Japan", "Brazil", "Germany", "Nigeria", "India", "Mexico"]
GENRES = [("jazz",), ("pop", "dance"), ("techno",), ("afrobeats", "pop"), ("classical",)]


def make_stations() -> list[Candidate]:
    """30 fake stations: every country paired with every genre set."""
    return [
        Candidate(id=i * len(GENRES) + j + 1, country=country, genres=genres)
        for i, country in enumerate(COUNTRIES)
        for j, genres in enumerate(GENRES)
    ]


def by_id(stations, station_id):
    return next(s for s in stations if s.id == station_id)


def test_never_suggests_the_current_station():
    stations = make_stations()
    current = stations[0]
    for seed in range(50):
        assert suggest(stations, current, rng=random.Random(seed)).id != current.id


def test_avoids_the_same_country_twice_in_a_row():
    stations = make_stations()
    current = by_id(stations, 1)  # Japan, jazz
    for seed in range(50):
        assert suggest(stations, current, rng=random.Random(seed)).country != "Japan"


def test_prefers_a_shared_genre():
    stations = make_stations()
    current = by_id(stations, 1)  # jazz
    for seed in range(50):
        assert "jazz" in suggest(stations, current, rng=random.Random(seed)).genres


def test_never_repeats_a_station_played_this_session():
    stations = make_stations()
    current = stations[0]
    played = {current.id}
    for seed in range(len(stations) - 1):
        nxt = suggest(stations, current, played, rng=random.Random(seed))
        assert nxt.id not in played
        played.add(nxt.id)
        current = nxt


def test_still_suggests_something_once_everything_was_played():
    stations = make_stations()
    played = {s.id for s in stations}
    nxt = suggest(stations, stations[0], played, rng=random.Random(1))
    assert nxt is not None and nxt.id != stations[0].id


def test_falls_back_to_the_same_country_when_nothing_else_is_left():
    stations = [Candidate(1, "Japan", ("jazz",)), Candidate(2, "Japan", ("pop",))]
    assert suggest(stations, stations[0]).id == 2


def test_returns_none_only_when_there_is_no_other_station():
    only = Candidate(1, "Japan", ("jazz",))
    assert suggest([only], only) is None
    assert suggest([], None) is None


def test_works_without_a_current_station():
    assert suggest(make_stations(), None, rng=random.Random(3)) is not None


def test_prefers_a_country_the_user_has_no_stamp_for():
    stations = [
        Candidate(1, "Japan", ("rock",)),
        Candidate(2, "Brazil", ("folk",)),  # stamped
        Candidate(3, "Kenya", ("folk",)),   # new country
    ]
    owned = Owned(countries={"Brazil"}, genres={"folk", "rock"})
    for seed in range(20):
        assert suggest(stations, stations[0], owned=owned, rng=random.Random(seed)).id == 3


def test_still_returns_something_when_few_stations_match():
    stations = [Candidate(1, "Japan", ("jazz",)), Candidate(2, "Peru", ("cumbia",))]
    assert suggest(stations, stations[0]).id == 2  # no genre match, still suggested


def test_score_ignores_genre_case_and_padding():
    a = Candidate(1, "Japan", ("Jazz ",))
    b = Candidate(2, "Peru", (" jazz",))
    owned = Owned(countries={"Peru"}, genres={"jazz"})
    assert score(b, a, owned) == 2  # only the shared genre counts


def test_empty_country_never_counts_as_a_new_country_stamp():
    assert score(Candidate(1, "", ()), None, Owned()) == 0


# --- API: GET /api/recommend --------------------------------------------------


def station(id, country, genres, alive=True):
    return Station(
        id=id, source_uuid=f"s{id}", name=f"Station {id}", country=country,
        latitude=10.0 + id, longitude=20.0 + id,
        stream_url=f"https://example.com/{id}.mp3", genres=genres, is_alive=alive,
    )


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(auth, "PBKDF2_ITERATIONS", 1_000)
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False)
    with factory() as db:
        db.add_all([
            station(1, "Japan", ["jazz"]),
            station(2, "Japan", ["jazz"]),
            station(3, "Brazil", ["jazz", "samba"]),
            station(4, "Germany", ["techno"]),
            station(5, "France", ["jazz"], alive=False),
        ])
        db.commit()

    def override_get_db():
        db = factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()
    engine.dispose()


def test_recommend_returns_a_station_with_a_reason(client):
    res = client.get("/api/recommend", params={"station_id": 1})
    assert res.status_code == 200
    body = res.json()
    assert body["id"] == 3  # jazz, but not Japan again; the dead French station is skipped
    assert body["reason"] == "More jazz, from Brazil"
    assert set(body) == {"id", "name", "country", "genres", "latitude", "longitude", "reason"}


def test_recommend_skips_played_stations(client):
    res = client.get("/api/recommend", params=[("station_id", 1), ("played", 3), ("played", 1)])
    assert res.json()["id"] == 4


def test_recommend_never_suggests_dead_stations(client):
    played = [("played", i) for i in (1, 2, 3, 4)]
    for _ in range(20):
        assert client.get("/api/recommend", params=[("station_id", 4), *played]).json()["id"] != 5


def test_recommend_works_without_a_station(client):
    assert client.get("/api/recommend").json()["id"] in {1, 2, 3, 4}


def test_recommend_with_an_unknown_station_id_still_suggests(client):
    assert client.get("/api/recommend", params={"station_id": 999}).status_code == 200


def test_recommend_rejects_a_non_numeric_played_id(client):
    assert client.get("/api/recommend", params={"played": "abc"}).status_code == 422


def test_recommend_uses_the_logged_in_users_stamps(client):
    client.post("/api/auth/signup", json={"email": "r@example.com", "password": "listen-to-radio"})
    # Earn Brazil + jazz + samba by listening to station 3.
    assert client.post("/api/stamps", json={"station_id": 3}).status_code == 200
    # From Germany (techno), logged out, Japan and Brazil tie. Once Brazil is
    # stamped, Japan still earns a new country stamp and Brazil earns nothing.
    for _ in range(20):
        body = client.get("/api/recommend", params={"station_id": 4}).json()
        assert body["country"] == "Japan"
        assert body["reason"] == "A new stamp: Japan"


def test_recommend_returns_204_when_no_other_station_exists(client):
    with next(app.dependency_overrides[get_db]()) as db:
        for s in db.query(Station).filter(Station.id != 1):
            s.is_alive = False
        db.commit()
    assert client.get("/api/recommend", params={"station_id": 1}).status_code == 204
