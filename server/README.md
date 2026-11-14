# Wander Frequency server

FastAPI backend.

## Setup

Requires Python 3.12+. All commands run from `server/`. See the
[top-level README](../README.md#running-locally) for Windows commands and
troubleshooting.

```
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m pytest                 # run tests
.venv/bin/uvicorn app.main:app --reload    # http://127.0.0.1:8000/api/health
```

## Layout

- `app/main.py` – FastAPI app and routes
- `app/db.py` – SQLAlchemy engine, session factory, declarative base
- `app/models.py` – `Station`, `User`, `Stamp`
- `scripts/radio_browser_spike.py` – data-quality spike (below)

## Testing

Run from `server/` after the setup above (pytest is already in
`requirements.txt`):

```
.venv/bin/python -m pytest          # whole suite
.venv/bin/python -m pytest -v tests/test_radio_browser_spike.py
```

| File | Covers |
| --- | --- |
| `tests/test_health.py` | `GET /api/health` |
| `tests/test_models.py` | Model defaults, unique user email, one stamp per user/kind/value |
| `tests/test_radio_browser_spike.py` | "Usable station" filters (coordinates, genre tags, HTTPS stream), paging, retries |

Conventions: build sample rows with a `make_*(**overrides)` helper, use an
in-memory SQLite engine (`sqlite://`) for database tests so
`wanderfrequency.db` is never touched, and fake `httpx` calls instead of
hitting Radio Browser. The suite needs no network access.

CI: [`.github/workflows/tests.yml`](../.github/workflows/tests.yml) runs this
suite on Python 3.12 and 3.14 for every pull request, whatever branch it
targets, and on pushes to `main`. It also fails if a test leaves a `.db` file
in `server/`.

Not covered yet, because the code does not exist: the nightly import, stream
health checks, recommendations, and stamp-awarding logic. Browser checks for
the frontend are also still to come.

## Radio Browser spike (2026-10-31)

Usable = has coordinates, at least one genre tag, and an HTTPS stream.
Run against `de1.api.radio-browser.info` with `hidebroken=true`:

| Filter                | Stations | Share of total |
| --------------------- | -------- | -------------- |
| Total                 | 62,363   | 100%           |
| With coordinates      | 13,846   | 22.2%          |
| With genre tags       | 41,631   | 66.8%          |
| With HTTPS stream     | 40,276   | 64.6%          |
| **All three (usable)** | **9,142** | **14.7%**     |

The usable set spans 156 countries and clears the proposal's 2,000-station
threshold by a wide margin, so no second data source is needed yet. Coordinates
are the limiting filter. These counts do not include our own stream health
checks, so the live number will be lower.

Gotcha: the API silently caps an unpaginated `/stations` request at 1,000 rows
(an unpaginated run reported 803 usable). Always pass `limit` and `offset`.
Pages of 10,000 got a connection reset, so the script uses 2,000 with retries.
