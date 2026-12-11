// Globe page: spin the globe, click to tune in, listen to a real stream,
// and earn passport stamps after 30 seconds.
//
// Stations: GET /api/stations/points (falls back to DEMO_STATIONS from data.js).
// Stream URL: GET /api/stations/{id} for the station you pick.
// Stamps: POST /api/stamps after LISTEN_SECONDS of actual sound.
// Next station: GET /api/recommend (falls back to a random unplayed station).
// Dead streams: POST /api/stations/{id}/report-failure so the server can check them.

(function () {
  // Add ?fast to the URL to earn stamps after 5s instead of 30s (handy for demos).
  const LISTEN_SECONDS = new URLSearchParams(location.search).has("fast") ? 5 : 30;
  // How long a stream gets to start before we call it dead (from the design doc).
  const START_TIMEOUT_MS = 10000;

  const $ = (id) => document.getElementById(id);
  const card = $("stationCard");
  const playBtn = $("playBtn");
  const stampBar = $("stampBar");
  const stampText = $("stampText");
  const miniStamp = $("miniStamp");
  const statusEl = $("cardStatus");

  let stations = [];        // [{ id, name, latitude, longitude, country, genres }]
  let demoMode = false;     // true when showing DEMO_STATIONS
  let current = null;       // station on the card
  let streamUrl;            // current station's stream (undefined = still loading, null = none)
  let detailReady = Promise.resolve();
  let selectToken = 0;      // ignores answers that arrive after you switched stations

  let wantPlay = false;     // the person pressed Play
  let audible = false;      // sound is actually coming out (only then does the timer run)
  let listened = 0;         // seconds of real listening on this station
  let lastTick = 0;
  let earnState = "idle";   // idle | sending | retrying | done
  let retryTimer = null;    // pending automatic retry of a failed stamp save
  let retryCount = 0;
  let level = 0;            // waveform loudness, eases between 0 and 1
  let pin = null;           // red map pin
  let startTimer = null;
  const played = new Set();   // station ids heard this session (sent to /api/recommend)
  let suggestion = null;      // the suggested next station, shown on the card
  let lastFailed = false;     // the current station's stream failed to start

  // ---------- map ----------
  // All map colors come from CSS variables, so light/dark are defined in one place (style.css).
  function mapColors() {
    return {
      ocean: WF.cssColor("--ocean"),
      land: WF.cssColor("--land"),
      border: WF.cssColor("--border"),
      atmosphere: WF.cssColor("--atmosphere"),
    };
  }

  // Soft glow around the globe's edge so it doesn't look cut out of the background.
  function skySpec(c) {
    return {
      "sky-color": c.atmosphere,
      "horizon-color": c.atmosphere,
      "fog-color": c.atmosphere,
      "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.9, 4, 0.6, 7, 0],
    };
  }

  function buildStyle() {
    const c = mapColors();
    return {
      version: 8,
      projection: { type: "globe" },
      sky: skySpec(c),
      transition: { duration: 0, delay: 0 }, // instant recolor on theme switch
      sources: {
        world: { type: "vector", url: "https://demotiles.maplibre.org/tiles/tiles.json" },
      },
      layers: [
        { id: "ocean", type: "background", paint: { "background-color": c.ocean } },
        { id: "land", type: "fill", source: "world", "source-layer": "countries",
          paint: { "fill-color": c.land, "fill-outline-color": c.border } },
      ],
    };
  }

  const map = new maplibregl.Map({
    container: "map",
    style: buildStyle(),
    center: [-40, 30],
    zoom: 1.6,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

  // Filter for the single-station highlight layers (selected, suggested).
  // Clusters have no id, so without the "has point_count" check, ["get","id"] == null
  // would match every cluster whenever nothing is selected.
  function onlyStation(id) {
    return ["all", ["!", ["has", "point_count"]], ["==", ["get", "id"], id ?? null]];
  }

  function toGeoJSON(list) {
    return {
      type: "FeatureCollection",
      features: list.map((s) => ({
        type: "Feature",
        properties: { id: s.id },
        geometry: { type: "Point", coordinates: [s.longitude, s.latitude] },
      })),
    };
  }

  // ---------- stations ----------
  let demoReason = "";
  async function fetchStations() {
    try {
      const res = await fetch("/api/stations/points");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.stations) && data.stations.length) return data.stations;
        demoReason = "Practice stations for now · real ones arrive after the station import";
      } else {
        demoReason = `The airwaves are quiet right now (error ${res.status}) · showing practice stations`;
      }
    } catch (e) {
      demoReason = "The airwaves are quiet right now · showing practice stations";
    }
    demoMode = true;
    return DEMO_STATIONS;
  }

  const stationsReady = fetchStations().then((list) => {
    stations = list;
    const source = map.getSource && map.getSource("stations");
    if (source) source.setData(toGeoJSON(stations));
    if (demoMode) $("mapHint").textContent = demoReason;
  });

  map.on("load", () => {
    map.addSource("stations", {
      type: "geojson",
      data: toGeoJSON(stations), // may still be empty; filled in by stationsReady
      cluster: true,
      clusterRadius: 40,
      clusterMaxZoom: 4,
    });

    // Illustrated look: soft mustard glow under every station, little glowing
    // dots, plump coral clusters. Colors come from the CSS palette.
    const ink = WF.cssColor("--ink");
    const cream = WF.cssColor("--cream");
    map.addLayer({
      id: "glow", type: "circle", source: "stations",
      paint: {
        "circle-color": WF.cssColor("--mustard"),
        "circle-opacity": 0.45,
        "circle-blur": 1,
        "circle-radius": ["case", ["has", "point_count"],
          ["step", ["get", "point_count"], 18, 10, 22, 100, 26, 1000, 30], 11],
      },
    });
    map.addLayer({
      id: "clusters", type: "circle", source: "stations", filter: ["has", "point_count"],
      paint: {
        "circle-color": WF.cssColor("--coral"),
        "circle-stroke-color": ink,
        "circle-stroke-width": 2,
        "circle-radius": ["step", ["get", "point_count"], 9, 10, 12, 100, 15, 1000, 18],
      },
    });
    map.addLayer({
      id: "points", type: "circle", source: "stations", filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": WF.cssColor("--mustard"),
        "circle-radius": 5,
        "circle-stroke-color": ink,
        "circle-stroke-width": 1.5,
      },
    });
    map.addLayer({
      id: "selected", type: "circle", source: "stations",
      filter: onlyStation(current ? current.id : null),
      paint: {
        "circle-color": WF.cssColor("--coral"),
        "circle-radius": 8,
        "circle-stroke-color": cream,
        "circle-stroke-width": 3,
      },
    });

    // Ring around the suggested next station.
    map.addLayer({
      id: "suggested", type: "circle", source: "stations",
      filter: onlyStation(suggestion ? suggestion.id : null),
      paint: {
        "circle-color": "rgba(0,0,0,0)",
        "circle-radius": 11,
        "circle-stroke-color": WF.cssColor("--teal"),
        "circle-stroke-width": 3,
      },
    });

    ["clusters", "points"].forEach((layer) => {
      map.on("mouseenter", layer, () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", layer, () => { map.getCanvas().style.cursor = ""; });
    });
  });

  map.on("click", (e) => {
    if (!stations.length) return;
    const hits = map.getLayer("clusters")
      ? map.queryRenderedFeatures(e.point, { layers: ["clusters", "points"] })
      : [];

    if (hits.length) {
      const f = hits[0];
      if (f.properties.cluster) {
        map.easeTo({ center: f.geometry.coordinates, zoom: map.getZoom() + 2 });
        return;
      }
      selectStation(stations.find((s) => s.id === f.properties.id));
      return;
    }

    // Clicked open map: tune to the closest station.
    const near = nearestStation(e.lngLat);
    selectStation(near.station, near.km);
  });

  // ---------- geometry ----------
  function distanceKm(lat1, lng1, lat2, lng2) {
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  }

  function nearestStation(lngLat) {
    let best = null;
    let bestKm = Infinity;
    for (const s of stations) {
      const km = distanceKm(lngLat.lat, lngLat.lng, s.latitude, s.longitude);
      if (km < bestKm) { best = s; bestKm = km; }
    }
    return { station: best, km: bestKm };
  }

  // ---------- station card ----------
  const countryOf = (station) => (station.country || "").trim();

  function selectStation(station, kmAway) {
    if (!station) return;
    // Picking the station that's already on the card keeps your listening progress.
    if (current && station.id === current.id && !card.hidden) {
      map.flyTo({ center: [station.longitude, station.latitude], zoom: Math.max(map.getZoom(), 2.4), duration: 800 });
      return;
    }
    const keepPlaying = wantPlay;
    stop();

    const token = ++selectToken;
    current = station;
    listened = 0;
    earnState = "idle";
    lastFailed = false;
    cancelRetry();
    played.add(station.id);
    setStatus("");
    showSuggestion(null);

    const country = countryOf(station);
    const genres = (station.genres || []).slice(0, 3).join(" · ");
    $("cardLocation").textContent = country ? WF.countryName(country) : "Somewhere";
    $("cardLocation").title = country;
    $("cardNum").textContent = `Station #${station.id}`;
    showDial(station);
    $("cardName").textContent = station.name;
    $("cardMeta").textContent = [
      genres,
      kmAway > 50 ? `nearest signal, ${Math.round(kmAway).toLocaleString()} km away` : "",
    ].filter(Boolean).join(" · ");

    renderMiniStamp(false);
    updateProgress();

    if (map.getLayer("selected")) map.setFilter("selected", onlyStation(station.id));
    if (pin) pin.remove();
    pin = new maplibregl.Marker({ color: WF.cssColor("--coral") }).setLngLat([station.longitude, station.latitude]).addTo(map);
    map.flyTo({ center: [station.longitude, station.latitude], zoom: Math.max(map.getZoom(), 2.4), duration: 1400 });

    card.hidden = false;
    $("mapHint").hidden = true;
    sizeCanvas();

    // Look up the stream URL now so Play starts quickly.
    streamUrl = undefined;
    detailReady = loadStreamUrl(station).then((url) => {
      if (token === selectToken) streamUrl = url;
    });

    loadSuggestion(station, token);
    if (keepPlaying) play();
  }

  async function loadStreamUrl(station) {
    if (demoMode || station.id < 0) return null;
    try {
      const res = await fetch(`/api/stations/${station.id}`);
      if (!res.ok) return null;
      return (await res.json()).stream_url || null;
    } catch (e) {
      return null;
    }
  }

  // The tuning dial is decoration: its needle sits at the station's longitude
  // and the readout shows the coordinates you've tuned to.
  function showDial(station) {
    const pct = ((station.longitude + 180) / 360) * 100;
    $("dialNeedle").style.left = `${Math.min(97, Math.max(3, pct))}%`;
    const lat = `${Math.abs(station.latitude).toFixed(1)}°${station.latitude >= 0 ? "N" : "S"}`;
    const lng = `${Math.abs(station.longitude).toFixed(1)}°${station.longitude >= 0 ? "E" : "W"}`;
    $("dialReadout").textContent = `${lat} · ${lng}`;
  }

  function renderMiniStamp(pop) {
    const country = countryOf(current);
    if (!country) { miniStamp.replaceChildren(); return; }
    const owned = WF.getStamps().find((st) => st.kind === "country" && st.value === country);
    miniStamp.replaceChildren(WF.stampEl(WF.stampLook("country", country), owned && owned.earned_at));
    miniStamp.classList.toggle("locked", !WF.hasStamp("country", country));
    miniStamp.classList.remove("pop");
    if (pop) {
      void miniStamp.offsetWidth; // restart the pop animation
      miniStamp.classList.add("pop");
    }
  }

  function closeCard() {
    stop();
    cancelRetry();
    card.hidden = true;
    current = null;
    $("mapHint").hidden = false;
    if (pin) { pin.remove(); pin = null; }
    if (map.getLayer("selected")) map.setFilter("selected", onlyStation(null));
    showSuggestion(null);
  }

  function setStatus(msg) {
    statusEl.textContent = msg;
    statusEl.hidden = !msg;
  }

  function updateProgress() {
    if (!current) return;
    const loggedIn = !!WF.currentUser();
    const pct = earnState === "done" ? 100 : Math.min(100, (listened / LISTEN_SECONDS) * 100);
    stampBar.style.width = pct + "%";

    if (earnState === "done" || earnState === "retrying") return; // text already set by earn()
    if (earnState === "sending") { stampText.textContent = "Stamping your passport…"; return; }

    const left = Math.max(0, Math.ceil(LISTEN_SECONDS - listened));
    const paused = !audible && listened > 0;
    if (!loggedIn) {
      stampText.textContent = audible
        ? `Log in to keep stamps · ${left}s`
        : paused
          ? `Paused · log in to keep stamps · ${left}s to go`
          : "Log in to collect stamps (listening is free!)";
    } else {
      stampText.textContent = audible
        ? `Keep listening… ${left}s to your stamp`
        : paused
          ? `Paused · ${left}s to your stamp`
          : `Listen for ${LISTEN_SECONDS}s to earn a stamp`;
    }
  }

  // ---------- audio ----------
  // Real playback uses an <audio> element; .m3u8 streams go through hls.js.
  // Demo stations (no stream URL) simulate playback so the page still works.
  const audio = new Audio();
  audio.preload = "none";
  let hls = null;

  function attach(url) {
    detach();
    if (/\.m3u8($|\?)/i.test(url) && window.Hls && Hls.isSupported()) {
      hls = new Hls();
      hls.on(Hls.Events.ERROR, (_e, data) => { if (data.fatal) failed(); });
      hls.loadSource(url);
      hls.attachMedia(audio);
    } else {
      audio.src = url;
    }
  }

  function detach() {
    if (hls) { hls.destroy(); hls = null; }
    if (audio.getAttribute("src")) {
      audio.removeAttribute("src");
      audio.load();
    }
  }

  function setAudible(on) {
    audible = on;
    if (on) lastTick = performance.now();
    $("liveDot").classList.toggle("on", on);
    card.classList.toggle("playing", on); // styling hook only
    updateProgress();
  }

  audio.addEventListener("playing", () => {
    if (!wantPlay) return;
    clearTimeout(startTimer);
    setStatus("");
    setAudible(true);
  });
  audio.addEventListener("waiting", () => {
    if (!wantPlay) return;
    setStatus("Finding the signal…");
    setAudible(false);
  });
  audio.addEventListener("error", () => { if (wantPlay) failed(); });

  async function play() {
    if (!current) return;
    const token = selectToken;
    wantPlay = true;
    playBtn.innerHTML = "&#10074;&#10074; Pause";
    setStatus("Tuning in…");

    await detailReady;
    if (token !== selectToken || !wantPlay) return;

    if (!streamUrl) {
      // Demo station: pretend it's playing.
      setStatus(demoMode ? "Practice station · pretend audio" : "");
      if (!demoMode) return failed();
      setAudible(true);
      return;
    }

    attach(streamUrl);
    clearTimeout(startTimer);
    startTimer = setTimeout(() => { if (wantPlay && !audible) failed(); }, START_TIMEOUT_MS);
    try {
      await audio.play();
    } catch (err) {
      // AbortError just means we switched stations mid-start.
      if (wantPlay && token === selectToken && err.name !== "AbortError") failed();
    }
  }

  function stop() {
    wantPlay = false;
    clearTimeout(startTimer);
    audio.pause();
    detach(); // live radio: start fresh next time instead of replaying old buffer
    playBtn.innerHTML = "&#9654; Tune in";
    setAudible(false);
  }

  function failed() {
    stop();
    lastFailed = true;
    setStatus(suggestion
      ? `This station is out of range, try another! Wander on to ${suggestion.name}.`
      : "This station is out of range, try another!");
    reportFailure(current);
  }

  // Tell the server, which checks the stream itself and hides it after repeated failures.
  function reportFailure(station) {
    if (!station || demoMode || station.id < 0) return;
    fetch(`/api/stations/${station.id}/report-failure`, { method: "POST" }).catch(() => {});
  }

  // ---------- volume ----------
  const volume = $("volume");
  try {
    const saved = parseFloat(localStorage.getItem("wf_volume"));
    if (saved >= 0 && saved <= 1) volume.value = String(saved);
  } catch (e) { /* storage blocked: keep default */ }
  audio.volume = parseFloat(volume.value);
  volume.addEventListener("input", () => {
    audio.volume = parseFloat(volume.value);
    try { localStorage.setItem("wf_volume", volume.value); } catch (e) { /* ignore */ }
  });

  // ---------- stamps ----------
  // If saving fails (server error, flaky Wi-Fi), the listening progress is kept
  // and the save is retried after these delays; then a "Try again" link appears.
  const RETRY_DELAYS_MS = [3000, 10000, 30000];

  function cancelRetry() {
    clearTimeout(retryTimer);
    retryTimer = null;
    retryCount = 0;
  }

  function scheduleRetry(stationId) {
    earnState = "retrying";
    if (retryCount < RETRY_DELAYS_MS.length) {
      const delay = RETRY_DELAYS_MS[retryCount++];
      stampText.textContent = `Couldn't save your stamp. Retrying in ${delay / 1000}s…`;
      retryTimer = setTimeout(() => {
        if (current && current.id === stationId) earn();
      }, delay);
      return;
    }
    // Out of automatic retries: let the person try again whenever they like.
    const button = document.createElement("button");
    button.type = "button";
    button.className = "link-btn";
    button.textContent = "Try again";
    button.addEventListener("click", () => {
      retryCount = 0;
      earn();
    });
    stampText.replaceChildren("Couldn't save your stamp. ", button);
  }

  async function earn() {
    clearTimeout(retryTimer);
    earnState = "sending";
    updateProgress();

    if (demoMode || current.id < 0) {
      earnState = "done";
      stampText.textContent = "Practice station · real stamps need real stations";
      return;
    }
    const stationId = current.id;
    const result = await WF.earnStamps(stationId);
    if (!current || current.id !== stationId) return;

    if (!result.ok && result.reason !== "login") {
      scheduleRetry(stationId); // keeps `listened`, so no need to listen again
      return;
    }

    cancelRetry();
    earnState = "done";
    if (!result.ok) {
      stampText.textContent = "Log in to keep stamps";
      WF.toast("Log in and your stamps will stick around");
      return;
    }

    const fresh = result.newStamps;
    if (!fresh.length) {
      stampText.textContent = "Already in your passport";
      return;
    }
    stampText.textContent = "Stamped! Into the passport it goes";
    renderMiniStamp(true);
    const countryStamp = fresh.find((s) => s.kind === "country");
    const genreCount = fresh.filter((s) => s.kind === "genre").length;
    const parts = [];
    if (countryStamp) parts.push(countryStamp.value);
    if (genreCount) parts.push(`${genreCount} genre${genreCount === 1 ? "" : "s"}`);
    WF.toast(`New stamp${fresh.length === 1 ? "" : "s"}! ${parts.join(" + ")} pressed into your passport`);
  }

  // ---------- suggested next station ----------
  // Offline fallback (demo stations, or the API is down): a random unplayed station.
  function localSuggestion(station) {
    let pool = stations.filter((s) => !played.has(s.id) && s.id !== station.id);
    if (!pool.length) pool = stations.filter((s) => s.id !== station.id);
    if (!pool.length) return null;
    return { ...pool[Math.floor(Math.random() * pool.length)], reason: "" };
  }

  async function fetchSuggestion(station) {
    if (demoMode || station.id < 0) return localSuggestion(station);
    const params = new URLSearchParams({ station_id: station.id });
    [...played].slice(-200).forEach((id) => params.append("played", id));
    try {
      const res = await fetch(`/api/recommend?${params}`, { credentials: "same-origin" });
      if (res.status === 204) return null; // no other live station
      if (res.ok) return await res.json();
    } catch (e) { /* network error: fall back below */ }
    return localSuggestion(station);
  }

  async function loadSuggestion(station, token) {
    const next = await fetchSuggestion(station);
    if (token !== selectToken) return; // you've moved on to another station
    showSuggestion(next);
    if (lastFailed && next) setStatus(`This station is out of range, try another! Wander on to ${next.name}.`);
  }

  function showSuggestion(next) {
    suggestion = next;
    const el = $("upNext");
    if (next) {
      const where = next.country ? WF.countryName(next.country) : "somewhere new";
      el.replaceChildren("Next stop: ", Object.assign(document.createElement("b"), { textContent: next.name }),
        ` · ${where}` + (next.reason ? ` · ${next.reason}` : ""));
    }
    el.hidden = !next;
    if (map.getLayer && map.getLayer("suggested")) {
      map.setFilter("suggested", onlyStation(next ? next.id : null));
    }
  }

  function nextStation() {
    if (!current) return;
    const next = suggestion || localSuggestion(current);
    if (!next) { WF.toast("No other stations in range right now"); return; }
    // After a failed stream, "Next" means "play something that works".
    const autoplay = lastFailed;
    selectStation(stations.find((s) => s.id === next.id) || next);
    if (autoplay && !wantPlay) play();
  }

  playBtn.addEventListener("click", () => (wantPlay ? stop() : play()));
  $("nextBtn").addEventListener("click", nextStation);
  $("cardClose").addEventListener("click", closeCard);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !card.hidden) closeCard(); });

  // ---------- waveform + timer loop ----------
  const canvas = $("wave");
  const ctx = canvas.getContext("2d");

  function sizeCanvas() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, r.width * dpr);
    canvas.height = Math.max(1, r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener("resize", sizeCanvas);

  // Wave colors come from the palette (the radio is cream in both themes).
  const waveColors = {};
  function readWaveColors() {
    waveColors.line = WF.cssColor("--coral");
    waveColors.base = WF.cssColor("--wave-base");
  }
  readWaveColors();

  // With reduced motion the wave is drawn once, standing still.
  const stillWave = window.matchMedia("(prefers-reduced-motion: reduce)");

  function drawWave(t) {
    if (stillWave.matches) t = 0;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const mid = h / 2;
    ctx.clearRect(0, 0, w, h);

    ctx.strokeStyle = waveColors.base;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(w, mid);
    ctx.stroke();

    ctx.strokeStyle = waveColors.line;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let x = 0; x <= w; x += 3) {
      const jitter = ((Math.sin(x * 12.9898 + Math.floor(t / 90)) * 43758.5453) % 1) * 0.6;
      const shape = Math.sin(x * 0.08 + t * 0.006) * 0.5 + Math.sin(x * 0.23 - t * 0.011) * 0.35 + jitter;
      const y = mid - shape * h * 0.38 * level;
      x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function loop(t) {
    if (audible && current) {
      const now = performance.now();
      listened += (now - lastTick) / 1000;
      lastTick = now;
      if (earnState === "idle" && listened >= LISTEN_SECONDS) earn();
      updateProgress();
    }
    level += ((audible ? 1 : 0) - level) * 0.08;
    if (!card.hidden) drawWave(t);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // ---------- passport cover ----------
  function updateCoverCount() {
    const el = $("coverCount");
    if (!WF.currentUser()) { el.textContent = "Log in to start collecting"; return; }
    const all = WF.getStamps();
    const countries = all.filter((s) => s.kind === "country").length;
    const genres = all.length - countries;
    el.textContent = `${countries} countr${countries === 1 ? "y" : "ies"} · ${genres} genre${genres === 1 ? "" : "s"}`;
  }

  window.addEventListener("wf:stamps", () => {
    updateCoverCount();
    if (current) { renderMiniStamp(false); updateProgress(); }
  });
  updateCoverCount();

  // Recolor the globe right away (no fade) so it matches the page's circular reveal.
  function applyMapTheme() {
    const c = mapColors();
    map.setPaintProperty("ocean", "background-color", c.ocean);
    map.setPaintProperty("land", "fill-color", c.land);
    map.setPaintProperty("land", "fill-outline-color", c.border);
    if (map.setSky) map.setSky(skySpec(c));
  }
  window.addEventListener("wf:theme", () => {
    // If the style is still loading, recolor once it's ready instead of skipping it.
    if (map.isStyleLoaded()) applyMapTheme();
    else map.once("idle", applyMapTheme);
  });
})();
