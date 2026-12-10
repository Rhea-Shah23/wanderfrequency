// Globe page: spin the globe, click to tune in, listen to a real stream,
// and earn passport stamps after 30 seconds.
//
// Stations: GET /api/stations/points (falls back to DEMO_STATIONS from data.js).
// Stream URL: GET /api/stations/{id} for the station you pick.
// Stamps: POST /api/stamps after LISTEN_SECONDS of actual sound.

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
  const played = new Set();

  // ---------- map ----------
  // All map colors come from CSS variables, so light/dark are defined in one place (style.css).
  function mapColors() {
    return {
      ocean: WF.cssVar("--ocean"),
      land: WF.cssVar("--land"),
      border: WF.cssVar("--border"),
      atmosphere: WF.cssVar("--atmosphere"),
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
  async function fetchStations() {
    try {
      const res = await fetch("/api/stations/points");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.stations) && data.stations.length) return data.stations;
      }
    } catch (e) { /* no API: fall through to demo stations */ }
    demoMode = true;
    return DEMO_STATIONS;
  }

  const stationsReady = fetchStations().then((list) => {
    stations = list;
    const source = map.getSource && map.getSource("stations");
    if (source) source.setData(toGeoJSON(stations));
    if (demoMode) $("mapHint").textContent = "Demo stations · real ones appear once the station import has run";
  });

  map.on("load", () => {
    map.addSource("stations", {
      type: "geojson",
      data: toGeoJSON(stations), // may still be empty; filled in by stationsReady
      cluster: true,
      clusterRadius: 40,
      clusterMaxZoom: 4,
    });

    map.addLayer({
      id: "clusters", type: "circle", source: "stations", filter: ["has", "point_count"],
      paint: {
        "circle-color": "#f0c35a",
        "circle-opacity": 0.9,
        "circle-stroke-color": "#241204",
        "circle-stroke-width": 1.5,
        "circle-radius": ["step", ["get", "point_count"], 10, 10, 14, 100, 18, 1000, 22],
      },
    });
    map.addLayer({
      id: "points", type: "circle", source: "stations", filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": "#ffd25a",
        "circle-radius": 6,
        "circle-stroke-color": "#241204",
        "circle-stroke-width": 1.5,
      },
    });
    map.addLayer({
      id: "selected", type: "circle", source: "stations",
      filter: ["==", ["get", "id"], current ? current.id : null],
      paint: {
        "circle-color": "#e02424",
        "circle-radius": 9,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2,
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
    cancelRetry();
    played.add(station.id);
    setStatus("");

    const country = countryOf(station);
    const genres = (station.genres || []).slice(0, 3).join(" · ");
    $("cardLocation").textContent = country ? WF.countryName(country) : "Somewhere";
    $("cardLocation").title = country;
    $("cardNum").textContent = `Station #${station.id}`;
    $("cardName").textContent = station.name;
    $("cardMeta").textContent = [
      genres,
      kmAway > 50 ? `closest station, ${Math.round(kmAway).toLocaleString()} km away` : "",
    ].filter(Boolean).join(" · ");

    renderMiniStamp(false);
    updateProgress();

    if (map.getLayer("selected")) map.setFilter("selected", ["==", ["get", "id"], station.id]);
    if (pin) pin.remove();
    pin = new maplibregl.Marker({ color: "#b51d1d" }).setLngLat([station.longitude, station.latitude]).addTo(map);
    map.flyTo({ center: [station.longitude, station.latitude], zoom: Math.max(map.getZoom(), 2.4), duration: 1400 });

    card.hidden = false;
    $("mapHint").hidden = true;
    sizeCanvas();

    // Look up the stream URL now so Play starts quickly.
    streamUrl = undefined;
    detailReady = loadStreamUrl(station).then((url) => {
      if (token === selectToken) streamUrl = url;
    });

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

  function renderMiniStamp(pop) {
    const country = countryOf(current);
    if (!country) { miniStamp.replaceChildren(); return; }
    miniStamp.replaceChildren(WF.stampEl(WF.stampLook("country", country)));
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
    if (map.getLayer("selected")) map.setFilter("selected", ["==", ["get", "id"], null]);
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
          ? `Paused · log in to keep stamps · ${left}s left`
          : "Log in to collect stamps (you can still listen)";
    } else {
      stampText.textContent = audible
        ? `Keep listening… ${left}s to collect this station's stamps`
        : paused
          ? `Paused · ${left}s left to collect this station's stamps`
          : `Listen for ${LISTEN_SECONDS}s to collect this station's stamps`;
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
    setStatus("Buffering…");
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
      setStatus(demoMode ? "Demo station · no real audio" : "");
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
    playBtn.innerHTML = "&#9654; Play";
    setAudible(false);
  }

  function failed() {
    stop();
    setStatus("This station isn't responding. Try Next station.");
  }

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
      stampText.textContent = "Demo station · stamps save once real stations are loaded";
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
      WF.toast("Log in to save stamps to your passport");
      return;
    }

    const fresh = result.newStamps;
    if (!fresh.length) {
      stampText.textContent = "You already have this station's stamps";
      return;
    }
    stampText.textContent = "Stamped! ✓";
    renderMiniStamp(true);
    const countryStamp = fresh.find((s) => s.kind === "country");
    const genreCount = fresh.filter((s) => s.kind === "genre").length;
    const parts = [];
    if (countryStamp) parts.push(countryStamp.value);
    if (genreCount) parts.push(`${genreCount} genre${genreCount === 1 ? "" : "s"}`);
    WF.toast(`New stamp${fresh.length === 1 ? "" : "s"}! ${parts.join(" + ")} added to your passport`);
  }

  function nextStation() {
    // Stand-in for GET /api/recommend: random station that hasn't been played yet.
    let pool = stations.filter((s) => !played.has(s.id) && s !== current);
    if (!pool.length) {
      played.clear();
      pool = stations.filter((s) => s !== current);
    }
    if (pool.length) selectStation(pool[Math.floor(Math.random() * pool.length)]);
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

  function drawWave(t) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const mid = h / 2;
    ctx.clearRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(216,152,30,0.55)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(w, mid);
    ctx.stroke();

    ctx.strokeStyle = "#d8981e";
    ctx.lineWidth = 2;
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
