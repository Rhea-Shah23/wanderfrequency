# wanderfrequency
cs222 group project <br>
Rhea Shah <br>
Aisvarya Nagapudi <br>
Ash Kansal <br> 
Suhani Kumar

## Running locally

The runnable part so far is the FastAPI backend in [`server/`](server/). A
static frontend prototype is on the `frontend/ui-mockups` branch and isn't
covered here yet.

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

### 2. Run the tests

From `server/`:

```sh
.venv/bin/python -m pytest        # Windows: .venv\Scripts\python -m pytest
```

Add `-v` to see each test, or pass a file such as `tests/test_health.py` to run
only that file. The tests need no internet access and never touch the real
database.

### 3. Run the server

From `server/`:

```sh
.venv/bin/uvicorn app.main:app --reload   # Windows: .venv\Scripts\uvicorn app.main:app --reload
```

Then open:

- http://127.0.0.1:8000/api/health, which should show `{"status":"ok"}`
- http://127.0.0.1:8000/docs for interactive API docs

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

More detail on the code layout and tests is in [`server/README.md`](server/README.md).
