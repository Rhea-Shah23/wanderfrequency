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

- `app/main.py` – FastAPI app, `/api/health`, `/api/stations/points`, gzip, serves `../frontend`
- `app/db.py` – SQLAlchemy engine (`WF_DATABASE_URL`), session factory, `get_db`
- `app/models.py` – `Station`, `User`, `LoginSession`, `Stamp`
- `app/auth.py` – sign up, log in, log out, `/api/auth/me` (session cookie)
- `app/stations.py` – `GET /api/stations/{id}` (stream URL), `POST /api/stations/{id}/report-failure`
- `app/stream_health.py` – server-side stream check; hides a station after 3 confirmed failures
- `app/recommend.py` – `GET /api/recommend`: next-station suggestion (pure `suggest()` + route)
- `app/stamps.py` – `GET`/`POST /api/stamps`: earn country and genre stamps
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
- Genre tags are split on commas, lowercased and de-duplicated. Tags that are a
  country name or code from the catalog, or a region/filler word in
  `NON_GENRE_TAGS` ("south-america", "music", "radio"...), are dropped, so they
  don't become genre stamps. A station whose tags were all places is kept with
  no genres. Synonyms are not merged.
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
| `tests/test_import_stations.py` | Genre cleanup (incl. place/filler tags), field mapping, upsert, health-field handling, failed imports |
| `tests/test_stations.py` | `GET /api/stations/points`, gzip |
| `tests/test_station_pipeline.py` | Fake catalog → real import → points, detail, stamps, recommend (golden file in `tests/fixtures/`) |
| `tests/test_auth.py` | Sign up, log in, log out, sessions, login rate limit |
| `tests/test_stamps.py` | Stamp rules: country + up to 3 genres, no duplicates, case/padding, per-user, dead stations, station detail |
| `tests/test_recommend.py` | `suggest()` on 30 fake stations (no repeats, country variety, genre match, new-stamp preference, fallbacks) and the route |
| `tests/test_stream_health.py` | Stream check (fake httpx), 3-strikes hiding, cooldown, report route |
| `tests/test_config.py` | `WF_DATABASE_URL` |
| `tests/test_frontend.py` | The server serves the pages |

Conventions: build sample rows with a `make_*(**overrides)` helper, use an
in-memory SQLite engine (`sqlite://`) for database tests so
`wanderfrequency.db` is never touched, and fake `httpx` calls instead of
hitting Radio Browser. The suite needs no network access.

CI: [`.github/workflows/tests.yml`](../.github/workflows/tests.yml) runs this
suite on Python 3.12 and 3.14 for every pull request, whatever branch it
targets, and on pushes to `main`. It also fails if a test leaves a `.db` file
in `server/`.

CI also fails if line coverage of `app/` drops below 70% (`--cov-fail-under=70`).

Not covered by automated tests: the frontend JavaScript (playback, map, card)
is checked by hand in a browser; see the demo script in the top-level README.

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
