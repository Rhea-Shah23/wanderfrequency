# QA handoff: Wander Frequency core demo (2026-12-06)

## Verdict: NO-GO for the core demo as designed

The app **cannot play a stream**. Playback in `frontend/js/globe.js` is simulated: it creates no `<audio>` element and never uses `streamUrl`. As a result, stamps are awarded for 30 s after pressing Play whether or not any audio exists. Map selection and passport logic work and are tested.

A **"prototype" demo is a GO** if it is presented honestly: map, then station card, then simulated listening, then a stamp, then the passport. It must use `?fast` and clear the 5 demo stamps first.

**What changes the call to GO:**
1. Implement `<audio>` playback per `frontend/README.md`. Time should count only between `playing` and `pause`/`waiting`, with a 10 s startup timeout and a visible error.
2. Return the stream URL from `GET /api/stations/points` (or serve it from the frontend data).
3. Remove `DEMO_STAMPS`.
4. If you demo on a phone, fix D8 (the card hides the station you picked).
5. Hear audio on the demo device using the manual checklist below.

The 9 `todo` tests in `playback.test.js` and `core-flow.test.js`, and the 2 expected-failure Playwright tests for audio, are the acceptance check for item 1. Remove each `todo` or `test.fail` marker as its behavior ships.

## What was tested, and on what

`main` contains only `/api/health` and the database models. The map, player and passport exist only in **open PRs**. I tested them on a **local** integration branch, `qa/release-integration`, which was never pushed:

`main` + #10 `feature/login-ui` (includes #6 frontend and #9 auth) + #12 `import-rheats2` + #7 `asn6-station-api`

- **#7 conflicts with #10 in `server/app/main.py`.** I resolved it by keeping #10's app setup and adding #7's `/api/stations/points` route above the static-file mount, using `app.db.get_db`. Whoever merges second will hit the same conflict.
- **Baseline before my changes:** every PR suite passed on its own branch (`main` 22, #7 13, #9 40, #10 46, #12 46). The merged branch passed 79/79.
- **Not used:** a stash on `qa/station-api-tests` (a genres-cleanup fix for #7). It is still there.

## Changed files (uncommitted, on `qa/release-integration`)

| File | What |
|---|---|
| `frontend-tests/` (new) | `package.json`, `package-lock.json`, `harness.js`, `fixtures.js`, and 6 `*.test.js` files. They use `node:test` and jsdom, with the real `frontend/*.html` and `js/*.js`. Only MapLibre, canvas, media, `fetch` and the clock are faked. |
| `frontend-tests/contract.test.js` (new) | Runs the real globe flows, records every station field the code reads, and checks the API response provides each one. |
| `frontend-tests/e2e/`, `playwright.config.js` (new) | Playwright browser tests: real WebGL map, real reloads, desktop and Pixel 7 viewports. `offline.js` serves MapLibre from `node_modules`, stubs tiles and streams, and fails a test on any other outside request. `server.js` is a static server for `frontend/`. |
| `fixtures/stations_points.json` (new) | The real `GET /api/stations/points` response for the pipeline catalog. Shared by both suites. |
| `server/tests/test_station_pipeline.py` (new) | Fake Radio Browser, then the real importer, the database, and `GET /api/stations/points`. Covers the stream-URL contract, the shared fixture (golden check) and the stamp rules in the database. |
| `.github/workflows/tests.yml` | New `frontend` job (Node 24): `npm ci`, `npm test`, then Playwright Chromium and `npm run e2e` (runs even if `npm test` fails); report uploaded on failure. |
| `README.md`, `server/README.md` | How to run the frontend, contract and browser tests, and the test table row. |

I made no production code changes apart from the merge-conflict resolution described above.

## Commands and results (all run; 3 repeat runs gave identical results)

```sh
cd server && .venv/bin/python -m pytest -v -rfxX
#   86 passed, 1 failed, 2 xfailed. No .db left in server/.
cd frontend-tests && npm ci && npm test
#   58 tests: 38 pass, 7 fail, 13 todo (all 13 todo tests currently fail, as expected)
cd frontend-tests && PW_CHANNEL=chrome npm run e2e   # CI: npx playwright install chromium, then npm run e2e
#   14 tests (7 per viewport): 9 pass, 4 expected failures, 1 fail (D8, mobile). About 45-50 s.
```

The browser suite ran on locally installed Google Chrome (`PW_CHANNEL=chrome`), 5 times with identical results. I did **not** run it on Playwright's bundled Chromium, which is what CI will use. It needed 2 workers: with 6 in parallel, software WebGL starved the CPU and runs took several minutes and timed out.

Other checks:
- **Syntax:** `node --check` on `frontend/js/*.js` and `compileall` on `server/` both passed. The repo has no build or type-check step.
- **Mutation check:** changing the 30 s threshold to 20 s made 6 more tests fail. Counting time while paused made 5 more fail.
- **Local server:** `uvicorn` served `/`, `/passport.html`, `/login.html` and `/api/stations/points` (all 200). `/api/stamps` and `/api/recommend` returned 404.
- **Python versions:** run on Python 3.14 only. 3.12 is not installed locally; CI covers it.

## Core feature status

| Feature | Status | Notes |
|---|---|---|
| Map: plot stations, click a dot, cluster zoom, click open map for nearest station, empty list | **PASS** | |
| Map in a real browser: WebGL globe renders, station dots drawn and hit-tested (hover, click), card fits on desktop and phone | **PASS** | Playwright |
| Map: selected station visible on a phone | **FAIL** | D8 |
| Map: malformed data, API-shaped stations | **FAIL** | D2, D5, D9 |
| Map: message when the map library can't load | **NOT IMPLEMENTED** | D7 |
| Map: load stations from the API, show failed-load state | **NOT IMPLEMENTED** | Stations are hard-coded in `js/data.js` |
| Playback: play/pause, switching stations, close or Esc, Next station | **PASS** (simulated) | |
| Playback: real audio, stream URL, errors, timeout, late events | **NOT IMPLEMENTED** | Demo blocker; 9 `todo` tests in `playback.test.js` and `core-flow.test.js` |
| Passport: 30 s threshold, pause excluded, no carry-over between stations, selection alone earns nothing, replay earns nothing, new place with a known genre, reload persists, clear | **PASS** | |
| Passport: new genre in a known place, genre letter case, clean start | **FAIL** | D3, D4, D6 |
| Passport: a failed playback earns no stamp | **BLOCKED** | There is no failure state. Today a dead stream *would* earn a stamp. |
| Integration: select, play, stamp, reload, passport | **PASS** | `core-flow.test.js` (jsdom) and Playwright with real reloads, on desktop and phone; simulated audio |
| Stations API returns the stream URL | **FAIL** | D1 |

## Defects (each one is reproduced by the named failing test)

**D1 (blocks real playback).** `GET /api/stations/points` has no stream URL.
- Test: `test_each_station_includes_the_stream_url_the_player_needs`
- Repro: import any station, then call `GET /api/stations/points`.
- Expected: each station includes `stream_url`. `js/data.js` documents `streamUrl` as part of this endpoint's shape.
- Actual: only `id`, `name`, `latitude`, `longitude`, `country` and `genres`.

**D2 (blocks wiring to the API).** A station without `label` or `stamp` crashes selection.
- Test: `a station with only API fields ... can still be selected`
- Repro: give a station only the fields the API returns, then click it.
- Expected: the station card opens.
- Actual: `TypeError: Cannot read properties of undefined (reading 'replace')` in `WF.stampEl`, and the card never opens.

**D3 (design rule; demo-visible).** A new genre in an already-stamped place earns nothing.
- Test: `a new genre in an already-stamped place still earns the genre`
- Repro: earn a Tokyo/Jazz stamp, then open a Tokyo/City Pop station.
- Expected: City Pop can be earned.
- Actual: the card says "This stamp is in your passport". Stamps are keyed only by `city|country`.

**D4 (minor).** "Jazz" and "jazz" count as two genres.
- Test: `genre stamps ignore letter case`
- The importer lowercases genres, but the passport groups them by exact text.

**D5 (minor; the API already filters these out).** A station with null coordinates is plotted and can be picked as "nearest".
- Test: `a station without coordinates is neither plotted nor chosen as nearest`
- Null coordinates are read as (0, 0).

**D6 (demo-visible; workaround exists).** A new browser starts with 5 unearned demo stamps (Tokyo, Kyushu, Berlin, Juneau, Cancún), so those places can't be earned.
- Test: `a brand-new user's passport is empty`
- Workaround: Passport → "Clear passport (testing)".

**D7 (demo risk on a bad network).** If the map library can't load from unpkg, the page breaks with no message.
- Test (expected failure): `if the map library can't load, the page says so`
- Repro: block `unpkg.com`, then open the globe.
- Expected: a visible message.
- Actual: `maplibregl is not defined`. The map is blank, and the hint still says "Spin the globe and click anywhere to tune in". The map tiles (`demotiles.maplibre.org`) and fonts are also loaded from outside sites.

**D8 (demo-visible on phones).** The station card covers the station you just picked.
- Test: `the selected station is not hidden behind the station card` (mobile project)
- Repro: on a 412×839 viewport, tap the map.
- Expected: the selected station stays visible.
- Actual: the station is flown to the map centre (y = 489) but the docked card starts at y = 466. Only the tip of the pin shows, and the station can't be tapped. Desktop is fine.

**D9 (contract; becomes real when the globe is wired to the API).** The globe reads `city`, `genre`, `label`, `lat`, `lng` and `stamp`; the API sends none of them.
- Test: `every station field the globe reads is provided by the API`
- It sends `latitude`/`longitude`/`genres` instead and has no label, city or stamp style.
- Fix with a mapping function in the frontend (and run it inside `apiStations()` in `contract.test.js`), extra API fields, or both. D1 and D2 are specific cases of this gap.

Cosmetic: clicking open map near a station with no genre shows the text "undefined · closest station, N km away". This is part of the failing test `a station with no genre does not show 'undefined'`.

## Secondary features

| Feature | Status |
|---|---|
| "Next station" (stand-in for recommendations) | PASS: visits every station before repeating and never re-picks the current one |
| Login state in the user menu | PASS, including when the auth API is unreachable |
| Mood recommendations, listening history, search (keyword or semantic), station details beyond the card, send/receive stamps or songs, inbox | **Not implemented on any branch.** `/api/recommend` and `/api/stamps` are strict xfails that will flag when they ship. |

## Product decisions needed before the deadline

1. **What does "region" mean?** The frontend stamps by city. The `Stamp` model has `kind = "country" | "genre"`. These disagree, so Tokyo and Kyushu are two stamps in the UI but one in the database.
2. **Should genres be separate stamps?** The design implies yes (D3). Today genres are only derived from place stamps. Decide whether one listen can earn both; the database already allows it.
3. **What is the listen threshold, and does it apply to the demo?** It is 30 s, or 5 s with `?fast`. Decide which one to demo. Also decide whether paused or buffering time counts; the README says it shouldn't.
4. **Where do passports live?** Today it's per browser (localStorage), not per account, so a different logged-in user on the same browser sees the same passport.
5. **What about stations with no city?** Two such stations in the same country collapse into one place stamp (`undefined|Country`). This was observed but has no test because the expected behavior isn't defined.
6. **Demo stamps:** keep or remove them (D6).

## Coverage gaps (need a real browser)

- Real map tiles (land outlines): the browser tests stub tiles as empty, so only the ocean and station dots are drawn. Cluster clicks are tested only in jsdom.
- Real audio, autoplay policies, HLS (`.m3u8`) streams, and the mobile Safari audio unlock. There is no audio code to test yet.
- Safari and Firefox: the browser tests run on Chromium only. The phone project is emulated Chromium (Pixel 7), not a real iPhone.
- Login UI flows in the browser. The auth API itself is covered by #9's pytest suite.
- Accessibility: stations can only be picked by clicking or tapping the map; there is no keyboard route. Not tested; product decision.

## 10-minute manual smoke checklist (FOR A HUMAN on the demo device and browser)

I had no access to a deployed build and can't hear audio, so every item below is unverified.

1. **(1 min)** Open the deployed URL in a private window. The globe renders, the "Spin the globe" hint shows, and there are no console errors.
2. **(1 min)** On a phone, tap the map. **Known failure D8:** the card covers the station you picked.
   Then check the map controls: drag to spin, scroll or pinch to zoom, use the +/- buttons, click a cluster (it zooms in), and switch light/dark from the user menu.
3. **(1 min)** Clean state: open Passport. Expected: "No stamps yet". **Known failure D6:** 5 stamps appear. Click "Clear passport", then return to the globe.
4. **(3 min)** Audio: play 3 stations from different regions and fill in the table below. Today no audio will play (simulated); record that as the result.

   | Station / region | Audio heard? | Time to audible |
   |---|---|---|
   | Asia: | | |
   | Europe: | | |
   | Americas or Africa: | | |

5. **(1 min)** Recovery: play a station whose stream is down, or turn on airplane mode before pressing Play. Expected: a visible error and no stamp. Today the progress bar keeps counting.
6. **(2 min)** Passport from clean state: open `index.html?fast`, select a new place, press Play, and wait 5 s. You should see the "New stamp!" toast and the cover count go up. Open Passport: the stamp is there, and the Genres tab shows its genre. Replay the same station: no second toast.
7. **(1 min)** Persistence: refresh both pages. The stamp is still there, and the station card says "This stamp is in your passport". Log in, then log out: the stamps stay (they're per browser).
