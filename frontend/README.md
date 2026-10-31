# Wander Frequency — frontend prototype

Static HTML/CSS/JS version of the UX sketches. It does not talk to the backend yet:
stations come from `js/data.js` and playback is simulated.

## Run it

```bash
cd frontend
python -m http.server 8000
```

Open http://localhost:8000. Add `?fast` (http://localhost:8000/?fast) to earn stamps after 5 seconds instead of 30.

## What's here

| File | What it does |
|---|---|
| `index.html` + `js/globe.js` | Globe page: MapLibre globe with clustered station dots, click anywhere to tune to the nearest station, station card with play/pause, waveform, "Next station", and a 30-second stamp timer |
| `passport.html` + `js/passport.js` | Passport page: stamps scattered across a two-page spread, Places / Genres toggle, paging |
| `js/common.js` | Stamp storage (localStorage for now), stamp drawing, user menu, light/dark theme, toasts |
| `js/data.js` | Fake stations shaped like `GET /api/stations/points`, plus demo stamps |
| `css/style.css` | All styles |

## Hooking up the backend later

- `js/globe.js`: replace `STATIONS` with a fetch to `GET /api/stations/points`, and `nextStation()` with `GET /api/recommend`.
- `js/common.js`: `getStamps()` → `GET /api/stamps`, `awardStamp()` → `POST /api/stamps`.
- `js/globe.js` `play()` / `stop()`: point an `<audio>` element at `station.streamUrl` (hls.js for `.m3u8`), count only time between `playing` and `pause`/`waiting`, and add the 10-second startup timeout.
