# Wander Frequency — frontend

Static HTML/CSS/JS pages served by the FastAPI server, which also provides the
API they call. No build step.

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
| `index.html` + `js/globe.js` | Globe page: stations from `GET /api/stations/points`, click to tune to the nearest one, real audio from `GET /api/stations/{id}` (hls.js for `.m3u8`), volume, a suggested next station from `GET /api/recommend` (shown on the card and ringed on the map), failed streams reported to `POST /api/stations/{id}/report-failure`, and after 30s of actual sound, `POST /api/stamps` |
| `passport.html` + `js/passport.js` | Your stamps from `GET /api/stamps`: Places (country stamps) and Genres tabs, paging |
| `login.html` + `js/login.js` | Log in / sign up page; returns to the page you came from |
| `js/common.js` | Stamps (loaded per account), how each stamp looks, user menu, light/dark theme, toasts |
| `js/data.js` | Demo stations, shown only when the API has no stations yet (before the import runs) |
| `css/style.css` | All styles |

## Good to know

- Stamps need you to be logged in. Logged out, you can still listen.
- The 30-second timer only counts while sound is actually playing (not while buffering).
- A stream that doesn't start within 10 seconds says "This station is out of range, try another!" and offers the suggested station; Wander on then plays it.
- If the recommend API can't be reached, Wander on falls back to a random unplayed station.
- If the station import hasn't run, the globe shows demo stations with simulated audio.
