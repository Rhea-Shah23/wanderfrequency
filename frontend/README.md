# Wander Frequency — frontend prototype

Static HTML/CSS/JS version of the UX sketches. It does not talk to the backend yet:
stations come from `js/data.js` and playback is simulated.

## Run it

The whole site (pages + API, so login works) runs from the FastAPI server:

```bash
cd server
.venv\Scripts\activate          # Windows (Mac/Linux: source .venv/bin/activate)
uvicorn app.main:app --reload
```

Open http://localhost:8000. Add `?fast` to the globe page to earn stamps after 5 seconds instead of 30.
API docs are at http://localhost:8000/docs.

(`py -m http.server` inside `frontend/` still shows the pages, but login won't work there.)

## What's here

| File | What it does |
|---|---|
| `index.html` + `js/globe.js` | Globe page: MapLibre globe with clustered station dots, click anywhere to tune to the nearest station, station card with play/pause, waveform, "Next station", and a 30-second stamp timer |
| `passport.html` + `js/passport.js` | Passport page: stamps scattered across a two-page spread, Places / Genres toggle, paging |
| `login.html` + `js/login.js` | Log in / sign up page; calls `/api/auth/login` and `/api/auth/signup`, then returns to the page you came from |
| `js/common.js` | Stamp storage (localStorage for now), stamp drawing, user menu (shows who's logged in, real Logout), light/dark theme, toasts |
| `js/data.js` | Fake stations shaped like `GET /api/stations/points`, plus demo stamps |
| `css/style.css` | All styles |

## Hooking up the backend later

- `js/globe.js`: replace `STATIONS` with a fetch to `GET /api/stations/points`, and `nextStation()` with `GET /api/recommend`.
- `js/common.js`: `getStamps()` → `GET /api/stamps`, `awardStamp()` → `POST /api/stamps`.
- `js/globe.js` `play()` / `stop()`: point an `<audio>` element at `station.streamUrl` (hls.js for `.m3u8`), count only time between `playing` and `pause`/`waiting`, and add the 10-second startup timeout.
