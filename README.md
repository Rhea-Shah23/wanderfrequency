# wanderfrequency
cs222 group project <br>
Rhea Shah <br>
Aisvarya Nagapudi <br>
Ash Kansal <br> 
Suhani Kumar

## Running locally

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
