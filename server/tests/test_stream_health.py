from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import stream_health
from app.db import Base, get_db
from app.main import app
from app.models import Station
from app.stream_health import MAX_FAILED_CHECKS, record_check, stream_is_alive

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)


def fake_stream(handler):
    """Replace httpx.stream with one that answers from `handler` (no network)."""
    @contextmanager
    def _stream(method, url, **kwargs):
        kwargs.pop("follow_redirects", None)
        with httpx.Client(transport=httpx.MockTransport(handler)) as client:
            with client.stream(method, url, **kwargs) as resp:
                yield resp
    return _stream


# --- stream_is_alive -----------------------------------------------------------


def test_stream_sending_audio_is_alive(monkeypatch):
    monkeypatch.setattr(httpx, "stream", fake_stream(lambda r: httpx.Response(200, content=b"ID3...")))
    assert stream_is_alive("https://example.com/live.mp3")


@pytest.mark.parametrize("code", [404, 500, 503])
def test_error_status_is_dead(monkeypatch, code):
    monkeypatch.setattr(httpx, "stream", fake_stream(lambda r: httpx.Response(code, content=b"x")))
    assert not stream_is_alive("https://example.com/live.mp3")


def test_empty_body_is_dead(monkeypatch):
    monkeypatch.setattr(httpx, "stream", fake_stream(lambda r: httpx.Response(200, content=b"")))
    assert not stream_is_alive("https://example.com/live.mp3")


@pytest.mark.parametrize("error", [httpx.ConnectError("refused"), httpx.ReadTimeout("slow")])
def test_network_errors_are_dead(monkeypatch, error):
    def handler(request):
        raise error
    monkeypatch.setattr(httpx, "stream", fake_stream(handler))
    assert not stream_is_alive("https://example.com/live.mp3")


def test_malformed_url_is_dead():
    assert not stream_is_alive("not a url")


# --- record_check ----------------------------------------------------------------


def make_station(**overrides):
    fields = dict(id=1, source_uuid="s1", name="Test FM", country="Japan", latitude=1.0,
                  longitude=2.0, stream_url="https://example.com/s1.mp3", genres=["jazz"],
                  is_alive=True, failed_checks=0)
    return Station(**{**fields, **overrides})


def test_station_is_hidden_after_three_failed_checks_in_a_row():
    s = make_station()
    for _ in range(MAX_FAILED_CHECKS - 1):
        record_check(s, alive=False, now=NOW)
        assert s.is_alive
    record_check(s, alive=False, now=NOW)
    assert not s.is_alive
    assert s.failed_checks == MAX_FAILED_CHECKS


def test_a_passing_check_resets_the_count():
    s = make_station(failed_checks=2)
    record_check(s, alive=True, now=NOW)
    assert s.failed_checks == 0 and s.is_alive and s.last_checked_at == NOW


# --- POST /api/stations/{id}/report-failure ---------------------------------------


@pytest.fixture
def factory():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False)
    with factory() as db:
        db.add(make_station())
        db.commit()
    yield factory
    engine.dispose()


@pytest.fixture
def client(factory):
    def override_get_db():
        db = factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def clock(monkeypatch):
    """Controllable 'now' for the stations router."""
    state = {"now": NOW}
    monkeypatch.setattr("app.stations.utcnow", lambda: state["now"])
    return state


def report(client):
    return client.post("/api/stations/1/report-failure")


def test_confirmed_failures_hide_the_station(client, clock, monkeypatch):
    monkeypatch.setattr(stream_health, "stream_is_alive", lambda url: False)
    for i in range(1, MAX_FAILED_CHECKS + 1):
        body = report(client).json()
        assert body["checked"] and body["failed_checks"] == i
        clock["now"] += stream_health.RECHECK_AFTER
    assert body["alive"] is False
    # Hidden everywhere the globe looks.
    assert client.get("/api/stations/1").status_code == 404
    assert client.get("/api/stations/points").json()["stations"] == []


def test_report_for_a_working_stream_does_not_count(client, clock, monkeypatch):
    monkeypatch.setattr(stream_health, "stream_is_alive", lambda url: True)
    body = report(client).json()
    assert body == {"station_id": 1, "alive": True, "failed_checks": 0, "checked": True}


def test_repeated_reports_within_the_cooldown_are_not_rechecked(client, clock, monkeypatch):
    calls = []
    monkeypatch.setattr(stream_health, "stream_is_alive", lambda url: calls.append(url) or False)
    for _ in range(10):
        report(client)
    assert len(calls) == 1
    body = report(client).json()
    assert body["failed_checks"] == 1 and body["alive"] and not body["checked"]


def test_cooldown_handles_naive_datetimes_from_sqlite(client, clock, monkeypatch):
    monkeypatch.setattr(stream_health, "stream_is_alive", lambda url: False)
    report(client)
    clock["now"] += timedelta(minutes=1)
    assert report(client).json()["checked"] is False


def test_report_for_unknown_station_is_404(client):
    assert client.post("/api/stations/999/report-failure").status_code == 404
