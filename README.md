# Wander Frequency

**A pocket travel radio for the whole planet.** Spin a globe, click anywhere, and
listen to a live radio station from that spot. When you're ready to move on,
Wander Frequency suggests where to go next, and every country and genre you
listen to earns a stamp in your passport.

CS 222 final project, University of Illinois Urbana-Champaign.

| Globe | Now playing | Passport |
|---|---|---|
| ![Globe](docs/screenshots/globe.jpg) | ![Radio card](docs/screenshots/radio-playing.jpg) | ![Passport](docs/screenshots/passport-places.jpg) |

## What it does

- **Listen anywhere.** Click the globe and the nearest live station starts
  playing. Station locations come from the free [Radio Browser](https://www.radio-browser.info/)
  directory (about 20,000 usable stations).
- **Wander on.** A suggested next station is ringed on the map with a short
  reason ("More jazz", "New country for your passport"). One button takes you
  there. The suggestion never repeats a station from this session or stays in
  the same country twice in a row, and prefers genres you just heard and stamps
  you don't have yet.
- **Passport.** Listen to a station for 30 seconds and you earn a stamp for its
  country and each of its genres, shown as rubber-ink stamps with the date.
  Stamps need an account.
- **Fails gracefully.** Live streams die. If one doesn't start, the card says
  it's out of range, the server double-checks the stream, and the next station
  plays instead. Stations that fail 3 confirmed checks are hidden.

## Major components

| Component | Where | What it is |
|---|---|---|
| Web pages | [`frontend/`](frontend/) | Two pages (globe, passport) plus a login page, in plain HTML/CSS/JavaScript. [MapLibre GL](https://maplibre.org/) draws the globe and [hls.js](https://github.com/video-dev/hls.js) plays HLS streams, both loaded from a CDN. |
| API server | [`server/app/`](server/app/) | Python 3.12+ and FastAPI. It serves the pages and the JSON API: stations, recommendations, accounts and stamps. |
| Database | `server/wanderfrequency.db` | SQLite through SQLAlchemy: stations, users, sessions, stamps. |
| Station import | `server/app/import_stations.py` | Downloads the Radio Browser catalog, drops unusable entries and junk tags, and stores the rest. |
| Recommendation engine | `server/app/recommend.py` | A pure, unit-tested `suggest()` function plus `GET /api/recommend`. |
| Stream health | `server/app/stream_health.py` | The server checks a stream itself before counting a failure against a station. |
| Accounts and stamps | `server/app/auth.py`, `stamps.py` | Email and password sign-up, PBKDF2 hashing, a session cookie, and the stamp rules. |
| Tests and CI | `server/tests/`, `.github/workflows/` | 159 pytest tests; GitHub Actions runs them with a 70% coverage minimum. |

Further detail is in [`server/README.md`](server/README.md) and
[`frontend/README.md`](frontend/README.md).

## How it fits together

```mermaid
flowchart LR
  RB[(Radio Browser<br/>public directory)] -- nightly import --> DB[(SQLite)]
  subgraph Server [FastAPI server]
    API[stations · recommend · auth · stamps]
    SH[stream health check]
  end
  DB <--> API
  API --- SH
  SH -. probes stream .-> ST[Live radio streams]
  subgraph Browser
    G[Globe page<br/>MapLibre + hls.js]
    P[Passport page]
  end
  G -- points, suggestion, failure reports --> API
  P -- stamps --> API
  G -- plays audio directly --> ST
```

1. The import job copies and cleans the Radio Browser catalog into SQLite.
2. The globe loads every station as a compact list (gzipped, about 3.7 MB down
   to 700 KB) and draws them as clusters and points.
3. A click finds the nearest station; the audio plays straight from the
   station's stream, not through our server.
4. The server picks the next suggestion, checks dead streams, and records stamps.

## Key design decisions

- **Python and FastAPI, not TypeScript and React.** The proposal said
  TypeScript, Express and React. The team already had Python and wanted fewer
  moving parts, so the pages are plain JavaScript served by the same server.
- **Load all stations once instead of by map area.** Compressed, the whole
  catalog is small enough, and it makes click-to-nearest instant and simple.
- **Suggestions are a pure function.** `suggest()` takes plain data and returns
  a station, so the rules (no repeats, new country, shared genre) are easy to
  unit-test without a database.
- **Rules relax instead of failing.** If every strict rule can't be met, the
  suggester drops the least important one, so a listener always gets a station.
- **The server verifies a stream before blaming it.** One browser hiccup
  shouldn't hide a station, so a station is hidden only after 3 confirmed
  failures from the server's own check.
- **Real data needed cleaning.** Raw tags included things like "jp" and
  "music", which became silly genre stamps, so the import filters them.
- **Style by tokens.** The look is a handful of CSS variables (a six-colour
  palette with checked contrast), with a night theme and reduced-motion support.

## By the numbers

- About 20,700 usable stations imported from about 67,000 fetched.
- 159 automated tests; CI requires 70% coverage.
- Stamps after 30 seconds of listening (5 seconds with `?fast`, for demos).

## Demo outline for a presentation

1. Open the globe and spin it. Click somewhere unexpected; a station starts.
2. Point out the radio card: dial, waveform, "Next stop" suggestion and why.
3. Press **Wander on** and show it tune to the suggestion.
4. Earn a stamp (use `?fast`), then open the Passport to see it press in.
5. Show a dead station: "out of range, try another", and it moves on.
6. Mention what's under the hood: the import, `suggest()` and the test suite.

The exact steps are in [Demo script](#demo-script-about-3-minutes) below.

## What we would do next

- Mood-based suggestions (the stretch goal).
- Stamps for logged-out visitors, saved locally and merged on sign-up.
- Browser end-to-end tests in CI, and Safari/iOS testing.
- A scheduled import and a bigger fix for noisy station data.

## Current state and limitations

The MVP works end to end: we ran the real import, clicked the globe, played
live streams, earned stamps and viewed the passport in Chrome.

- **Not built:** mood-based suggestions (a stretch goal), and stamps for
  logged-out visitors. You must log in to earn stamps.
- **Live streams are unreliable.** Some stations are down, geo-blocked, or play
  `http` audio the browser blocks. Expect to press **Wander on** now and then.
  The Radio Browser data also has noisy names, tags and coordinates.
- **Station data is a snapshot.** Rerun the import to refresh it. Without the
  import the globe shows 12 labelled demo stations with simulated audio.
- **Browsers:** tested in Chrome. Safari and iOS are untested, and browsers may
  need one click on the page before audio will play.
- **Phone layout:** works, but the now-playing card can cover the station you
  just picked on small screens.
- **Not production-ready:** SQLite, one server process, no email verification
  or password reset, and a simple login rate limit.
- **Design doc differences:** the original proposal described TypeScript,
  Express and React. We built Python, FastAPI and plain JavaScript instead; the
  other differences are listed in the pull request #15 description.
- The browser end-to-end tests written by our QA lead (`frontend-tests/`) live
  on a separate branch and aren't part of `main` yet.

## Team

| Person | Primary role and areas |
|---|---|
| **Rhea Shah** | Data pipeline and integration: Radio Browser import and genre cleanup, the recommendation engine, stream-health checks, wiring the globe to suggestions, the "pocket radio" visual redesign, and this documentation. |
| **Ash Kansal** | Frontend and accounts: the first globe and passport prototype, sign-up and login (with session auth), the stamps API and the account-backed passport. |
| **Aisvarya Nagapudi** | Station API: the stations and map-points endpoints, handling of missing station metadata, and their tests. |
| **Suhani Kumar** | QA and CI: station-validation tests, the GitHub Actions test workflow, the browser test suites and the release handoff. |

## Getting started

Wander Frequency has two pages, both served by one FastAPI server in
[`server/`](server/) (the pages themselves live in [`frontend/`](frontend/)):

- **Globe** (`/`): click anywhere to tune in to the nearest live station, see a
  suggested next station, and press **Wander on** to go there.
- **Passport** (`/passport.html`): the country and genre stamps you've earned by
  listening for 30 seconds (needs an account; sign up from the user menu).

The steps below work from a fresh clone.

### Prerequisites

- **Python 3.12 or newer.** Check with `python3 --version`. On macOS, install
  with `brew install python` or from [python.org](https://www.python.org/downloads/).
- **Git**, to clone the repo.

You don't need a separate database: the app uses SQLite, which is built into
Python. Every other dependency is listed in
[`server/requirements.txt`](server/requirements.txt) and installed by pip below.

### 1. Set up (once)

Use the block for your operating system. The Windows commands (with `\`)
don't work on a Mac, and the Mac ones don't work in PowerShell.

**macOS / Linux** (Terminal, zsh or bash):

```sh
cd server
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

**Windows** (PowerShell):

```powershell
cd server
py -m venv .venv
.venv\Scripts\pip install -r requirements.txt
```

This creates a virtual environment in `server/.venv`, so packages don't get
installed into your system Python. Run the install again whenever
`requirements.txt` changes.

**Configuration (optional).** No API keys are needed: Radio Browser is free and
keyless. Settings are environment variables, documented in
[`server/.env.example`](server/.env.example). To change them, copy it to
`server/.env` (gitignored), edit it, and add `--env-file .env` to the uvicorn
command below. The defaults work for local use.

### 1b. Load real stations (once, needs internet, about 2 minutes)

From `server/`:

```sh
.venv/bin/python -m app.import_stations   # Windows: .venv\Scripts\python -m app.import_stations
```

This downloads the Radio Browser catalog and stores about 20,000 usable
stations in `server/wanderfrequency.db`. Rerun it any time to refresh. If you
skip it, the globe shows 12 labelled demo stations with simulated audio.

### 2. Run the tests

From `server/`:

```sh
.venv/bin/python -m pytest        # Windows: .venv\Scripts\python -m pytest
```

Add `-v` to see each test, or pass a file such as `tests/test_health.py` to run
only that file. Add `--cov=app` for a coverage report (CI requires 70%). The
tests need no internet access and never touch the real database.

### 3. Run the server

From `server/`:

```sh
.venv/bin/uvicorn app.main:app --reload   # Windows: .venv\Scripts\uvicorn app.main:app --reload
```

Then open:

- http://127.0.0.1:8000/ for the globe (add `?fast` to earn stamps after 5 seconds)
- http://127.0.0.1:8000/passport.html for the passport
- http://127.0.0.1:8000/api/health, which should show `{"status":"ok"}`
- http://127.0.0.1:8000/docs for interactive API docs

### Demo script (about 3 minutes)

1. Open http://127.0.0.1:8000/?fast. User menu → **Log in / Sign up** → make an
   account (any email-shaped address, 8+ character password).
2. Click anywhere on the globe. The card shows the nearest station, and
   a "Next stop" suggestion ringed in teal on the map.
3. Press **Tune in**. After 5 seconds of actual sound you get a "New stamp!" toast.
4. Press **Wander on**: it tunes to the suggestion and keeps playing.
5. Open **Passport**: Places shows country stamps, Genres shows genre stamps.

Live streams are unreliable. If one doesn't start within 10 seconds the card
says "out of range", the server checks the stream, and **Wander on** plays the
suggestion instead. Stations that fail 3 confirmed checks are hidden.

`--reload` restarts the server when you save a file. Stop it with `Ctrl+C`.

### Optional: Radio Browser data spike

This script counts how many Radio Browser stations are usable. It needs
internet access and takes a few minutes. From `server/`:

```sh
.venv/bin/python scripts/radio_browser_spike.py
```

### Troubleshooting

- **`ModuleNotFoundError: No module named 'app'`**: run commands from inside
  `server/`, not from the repo root.
- **`No such file or directory: .venv/bin/python`**: you haven't done step 1
  yet, or you're in the wrong folder.
- **Port 8000 already in use**: add `--port 8001` to the uvicorn command.
- **The globe says "Practice stations"**: run the station import (step 1b).
- **A station won't play**: some streams are down or blocked by the browser;
  press Wander on. Audio may need one click on the page first (browser
  autoplay rules).

More detail on the code layout and tests is in [`server/README.md`](server/README.md).
