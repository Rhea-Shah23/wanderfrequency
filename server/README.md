# Wander Frequency server

FastAPI backend.

## Setup

```
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m pytest
.venv/bin/uvicorn app.main:app --reload   # GET /api/health
```

## Layout

- `app/main.py` – FastAPI app and routes
- `app/db.py` – SQLAlchemy engine, session factory, declarative base
- `app/models.py` – `Station`, `User`, `Stamp`
- `scripts/radio_browser_spike.py` – data-quality spike (below)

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
