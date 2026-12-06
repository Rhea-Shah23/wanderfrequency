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
- `app/radio_browser.py` – Radio Browser client and "usable station" filters
- `app/import_stations.py` – nightly station import (below)
- `scripts/radio_browser_spike.py` – data-quality spike (below)

## Nightly station import

From `server/`:

```
.venv/bin/python -m app.import_stations
```

It downloads the full Radio Browser catalog, keeps the usable stations, and
upserts them into `stations` in `wanderfrequency.db`, creating missing tables
first. Use `--database-url` to write somewhere else.

- Rows are matched on `source_uuid`, so reruns are safe.
- Genre tags are split on commas, lowercased and de-duplicated. Synonyms are not
  merged.
- Health-check fields are left alone, unless a station's stream URL changes, in
  which case they are reset.
- Nothing is deleted. A station that leaves the catalog, or stops passing the
  filters, keeps its last imported values.
- The write is one transaction. If the download fails or nothing is usable, the
  command exits non-zero and changes no stations.

A live run on 2026-12-04 fetched 67,007 stations and stored 20,652 from 200
countries; an immediate second run reported all 20,652 unchanged. That is far
more than the 9,142 in the spike below, mainly because many more catalog entries
now have coordinates (24,905, up from 13,846).

The command does not schedule itself. To run it nightly at 03:00 on macOS or
Linux, add this with `crontab -e`, using your own clone's path (the `cd`
matters, because the database path is relative):

```
0 3 * * * cd /path/to/wanderfrequency/server && .venv/bin/python -m app.import_stations >> import.log 2>&1
```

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
| `tests/test_import_stations.py` | Genre cleanup, field mapping, upsert, health-field handling, failed imports |
| `tests/test_station_pipeline.py` | Import -> database -> `GET /api/stations/points` end to end; stream URL contract; stamp uniqueness rules; planned `/api/stamps` and `/api/recommend` (strict xfail) |

Conventions: build sample rows with a `make_*(**overrides)` helper, use an
in-memory SQLite engine (`sqlite://`) for database tests so
`wanderfrequency.db` is never touched, and fake `httpx` calls instead of
hitting Radio Browser. The suite needs no network access.

CI: [`.github/workflows/tests.yml`](../.github/workflows/tests.yml) runs this
suite on Python 3.12 and 3.14 for every pull request, whatever branch it
targets, and on pushes to `main`. It also fails if a test leaves a `.db` file
in `server/`.

Not covered yet, because the code does not exist: stream
health checks, recommendations, and a stamp-awarding API. The frontend's
globe, player and passport logic is tested separately in
[`frontend-tests/`](../frontend-tests/) (see the top-level README). Real-browser
checks (audio, WebGL map) are still manual: see `QA_HANDOFF.md`.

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
