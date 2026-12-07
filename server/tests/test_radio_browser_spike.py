"""Tests for the "usable station" filters and paging in the Radio Browser radio_browser.

Usable = has coordinates, at least one genre tag, and an HTTPS stream.
No network access: httpx.get and fetch_page are replaced with fakes.
"""
import httpx
import pytest

from app import radio_browser


def make_raw_station(**overrides) -> dict:
    # Shape of one entry from Radio Browser's /json/stations response.
    fields = dict(
        stationuuid="abc-123",
        name="Test FM",
        country="Japan",
        geo_lat=35.68,
        geo_long=139.69,
        tags="jazz,lofi",
        url="http://example.com/stream",
        url_resolved="https://example.com/stream",
    )
    return {**fields, **overrides}


@pytest.mark.parametrize(
    "overrides, expected",
    [
        ({}, True),
        ({"geo_lat": 0.0, "geo_long": 32.58}, True),  # on the equator, not null island
        ({"geo_lat": None}, False),
        ({"geo_long": None}, False),
        ({"geo_lat": 0.0, "geo_long": 0.0}, False),  # null island = missing
    ],
)
def test_has_coords(overrides, expected):
    assert radio_browser.has_coords(make_raw_station(**overrides)) is expected


def test_has_coords_rejects_missing_keys():
    station = make_raw_station()
    del station["geo_lat"], station["geo_long"]
    assert radio_browser.has_coords(station) is False


@pytest.mark.parametrize(
    "tags, expected",
    [("jazz,lofi", True), ("rock", True), ("", False), ("   ", False), (None, False)],
)
def test_has_tags(tags, expected):
    assert radio_browser.has_tags(make_raw_station(tags=tags)) is expected


@pytest.mark.parametrize(
    "overrides, expected",
    [
        ({}, True),
        ({"url_resolved": "http://example.com/stream"}, False),
        ({"url_resolved": ""}, False),
        ({"url_resolved": None}, False),
        # Only the resolved URL counts; an HTTPS playlist link that redirects
        # to plain HTTP is not usable.
        ({"url": "https://example.com/a.pls", "url_resolved": "http://example.com/a"}, False),
    ],
)
def test_has_https(overrides, expected):
    assert radio_browser.has_https(make_raw_station(**overrides)) is expected


def test_fetch_all_pages_until_short_page(monkeypatch):
    calls = []
    pages = {0: [{"n": 1}, {"n": 2}], 2: [{"n": 3}, {"n": 4}], 4: [{"n": 5}]}

    def fake_fetch_page(limit, offset):
        calls.append((limit, offset))
        return pages[offset]

    monkeypatch.setattr(radio_browser, "fetch_page", fake_fetch_page)

    stations = radio_browser.fetch_all(page_size=2)

    assert [s["n"] for s in stations] == [1, 2, 3, 4, 5]
    assert calls == [(2, 0), (2, 2), (2, 4)]


def test_fetch_page_retries_transport_errors_then_raises(monkeypatch):
    attempts = []

    def failing_get(*args, **kwargs):
        attempts.append(kwargs["params"])
        raise httpx.ConnectError("connection reset")

    monkeypatch.setattr(radio_browser.httpx, "get", failing_get)
    monkeypatch.setattr(radio_browser.time, "sleep", lambda seconds: None)

    with pytest.raises(httpx.ConnectError):
        radio_browser.fetch_page(limit=2000, offset=4000, attempts=3)

    assert len(attempts) == 3
    assert attempts[0] == {"hidebroken": "true", "limit": 2000, "offset": 4000}


@pytest.mark.parametrize("status, expected_attempts", [(503, 3), (404, 1)])
def test_fetch_page_retries_only_server_errors(monkeypatch, status, expected_attempts):
    attempts = []

    def error_get(url, **kwargs):
        attempts.append(url)
        return httpx.Response(status, request=httpx.Request("GET", url))

    monkeypatch.setattr(radio_browser.httpx, "get", error_get)
    monkeypatch.setattr(radio_browser.time, "sleep", lambda seconds: None)

    with pytest.raises(httpx.HTTPStatusError):
        radio_browser.fetch_page(limit=2000, offset=0, attempts=3)

    assert len(attempts) == expected_attempts
