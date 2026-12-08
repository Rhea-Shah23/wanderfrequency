import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import auth, stamps
from app.db import Base, get_db
from app.main import app
from app.models import Station

PASSWORD = "radio-passport-1"


@pytest.fixture
def session_factory():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False)
    with factory() as db:
        db.add_all([
            Station(id=1, source_uuid="tokyo", name="Tokyo FM", country="Japan",
                    latitude=35.68, longitude=139.69, stream_url="http://example.com/tokyo.mp3",
                    genres=["J-Pop", " pop ", "j-pop"]),
            Station(id=2, source_uuid="osaka", name="Osaka Jazz", country="Japan",
                    latitude=34.69, longitude=135.50, stream_url="http://example.com/osaka.mp3",
                    genres=["Jazz"]),
            Station(id=3, source_uuid="berlin", name="Berlin Mix", country="Germany",
                    latitude=52.52, longitude=13.40, stream_url="http://example.com/berlin.mp3",
                    genres=["techno", "house", "ambient", "dub", "electro"]),
            Station(id=4, source_uuid="dead", name="Gone Radio", country="France",
                    latitude=48.86, longitude=2.35, stream_url="http://example.com/dead.mp3",
                    genres=["pop"], is_alive=False),
            Station(id=5, source_uuid="nowhere", name="No Country FM", country="",
                    latitude=0, longitude=0, stream_url="http://example.com/x.mp3", genres=[]),
        ])
        db.commit()
    yield factory
    engine.dispose()


@pytest.fixture
def client(session_factory, monkeypatch):
    monkeypatch.setattr(auth, "PBKDF2_ITERATIONS", 1_000)

    def override_get_db():
        db = session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()


def signup(client, email="ash@example.com"):
    response = client.post("/api/auth/signup", json={"email": email, "password": PASSWORD})
    assert response.status_code == 201


def earn(client, station_id):
    return client.post("/api/stamps", json={"station_id": station_id})


def kinds_and_values(stamp_list):
    return sorted((s["kind"], s["value"]) for s in stamp_list)


# ---------- earning ----------
def test_stamps_require_login(client):
    assert client.get("/api/stamps").status_code == 401
    assert earn(client, 1).status_code == 401


def test_first_listen_earns_country_and_genre_stamps(client):
    signup(client)
    response = earn(client, 1)
    assert response.status_code == 200
    # Genres are lowercased, trimmed, and de-duplicated ("J-Pop" and "j-pop" are one stamp).
    assert kinds_and_values(response.json()["new_stamps"]) == [
        ("country", "Japan"), ("genre", "j-pop"), ("genre", "pop"),
    ]


def test_listening_again_earns_nothing_new(client):
    signup(client)
    earn(client, 1)
    assert earn(client, 1).json()["new_stamps"] == []


def test_same_country_new_genre_only_adds_the_genre(client):
    signup(client)
    earn(client, 1)
    assert kinds_and_values(earn(client, 2).json()["new_stamps"]) == [("genre", "jazz")]


def test_genre_stamps_are_capped_per_station(client):
    signup(client)
    genres = [s for s in earn(client, 3).json()["new_stamps"] if s["kind"] == "genre"]
    assert len(genres) == stamps.MAX_GENRE_STAMPS_PER_STATION
    assert [g["value"] for g in genres] == ["techno", "house", "ambient"]


def test_station_without_country_or_genres_earns_nothing(client):
    signup(client)
    assert earn(client, 5).json()["new_stamps"] == []


@pytest.mark.parametrize("station_id", [4, 999])
def test_dead_or_unknown_station_is_404(client, station_id):
    signup(client)
    assert earn(client, station_id).status_code == 404


# ---------- listing ----------
def test_list_returns_my_stamps_with_station_names(client):
    signup(client)
    earn(client, 1)
    earn(client, 3)
    stamp_list = client.get("/api/stamps").json()
    assert len(stamp_list) == 1 + 2 + 1 + 3  # Japan, j-pop, pop, Germany, 3 genres
    tokyo = next(s for s in stamp_list if s["value"] == "Japan")
    assert tokyo["station_name"] == "Tokyo FM"
    assert tokyo["station_id"] == 1


def test_each_user_only_sees_their_own_stamps(client):
    signup(client, "ash@example.com")
    earn(client, 1)
    client.cookies.clear()

    signup(client, "rhea@example.com")
    assert client.get("/api/stamps").json() == []
    # Rhea can still earn Japan herself.
    assert ("country", "Japan") in kinds_and_values(earn(client, 1).json()["new_stamps"])


# ---------- station detail ----------
def test_station_detail_includes_stream_url(client):
    response = client.get("/api/stations/1")
    assert response.status_code == 200
    body = response.json()
    assert body["stream_url"] == "http://example.com/tokyo.mp3"
    assert body["name"] == "Tokyo FM"
    assert body["country"] == "Japan"


@pytest.mark.parametrize("station_id", [4, 999])
def test_station_detail_hides_dead_and_unknown(client, station_id):
    assert client.get(f"/api/stations/{station_id}").status_code == 404


def test_station_detail_only_matches_numbers(client):
    # Words like "points" must not be swallowed by /{station_id}.
    assert client.get("/api/stations/not-a-number").status_code == 404


# ---------- edge cases ----------
def add_station(session_factory, **fields):
    defaults = dict(latitude=1.0, longitude=2.0, stream_url="https://example.com/s.mp3")
    with session_factory() as db:
        db.add(Station(**{**defaults, **fields}))
        db.commit()


def test_genre_case_and_padding_do_not_make_a_new_stamp(client, session_factory):
    add_station(session_factory, id=10, source_uuid="seoul", name="Seoul Pop",
                country="Korea", genres=["  POP", "J-POP "])
    signup(client)
    earn(client, 1)  # earns "pop" and "j-pop"
    assert kinds_and_values(earn(client, 10).json()["new_stamps"]) == [("country", "Korea")]


def test_country_padding_does_not_make_a_new_stamp(client, session_factory):
    add_station(session_factory, id=11, source_uuid="nagoya", name="Nagoya FM",
                country="  Japan ", genres=["pop"])
    signup(client)
    earn(client, 1)
    assert earn(client, 11).json()["new_stamps"] == []


def test_stamps_survive_their_station_being_hidden(client, session_factory):
    signup(client)
    earn(client, 1)
    with session_factory() as db:
        db.get(Station, 1).is_alive = False
        db.commit()
    listed = client.get("/api/stamps").json()
    assert ("country", "Japan") in kinds_and_values(listed)
    assert {s["station_name"] for s in listed} == {"Tokyo FM"}


@pytest.mark.parametrize("body", [{}, {"station_id": "abc"}, {"station_id": None}])
def test_bad_earn_request_is_422(client, body):
    signup(client)
    assert client.post("/api/stamps", json=body).status_code == 422
