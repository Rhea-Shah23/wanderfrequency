// Globe page: spin the globe, click to tune in, fake playback, earn stamps.
// No backend yet. Stations come from data.js and audio is simulated.

(function () {
  // Add ?fast to the URL to earn stamps after 5s instead of 30s (handy for demos).
  const LISTEN_SECONDS = new URLSearchParams(location.search).has("fast") ? 5 : 30;

  const $ = (id) => document.getElementById(id);
  const card = $("stationCard");
  const playBtn = $("playBtn");
  const stampBar = $("stampBar");
  const stampText = $("stampText");
  const miniStamp = $("miniStamp");

  let current = null;       // station on the card
  let playing = false;
  let listened = 0;         // seconds of actual playback on this station
  let lastTick = 0;
  let level = 0;            // waveform loudness, eases between 0 and 1
  let pin = null;           // red map pin
  const played = new Set(); // like the "played list" the recommender will get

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

  function toGeoJSON(stations) {
    return {
      type: "FeatureCollection",
      features: stations.map((s) => ({
        type: "Feature",
        properties: { id: s.id },
        geometry: { type: "Point", coordinates: [s.lng, s.lat] },
      })),
    };
  }

  map.on("load", () => {
    // TODO(backend): replace STATIONS with: await (await fetch("/api/stations/points")).json()
    map.addSource("stations", {
      type: "geojson",
      data: toGeoJSON(STATIONS),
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
        "circle-radius": ["step", ["get", "point_count"], 10, 3, 14, 6, 18],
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
      filter: ["==", ["get", "id"], -1],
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
    const hits = map.getLayer("clusters")
      ? map.queryRenderedFeatures(e.point, { layers: ["clusters", "points"] })
      : [];

    if (hits.length) {
      const f = hits[0];
      if (f.properties.cluster) {
        map.easeTo({ center: f.geometry.coordinates, zoom: map.getZoom() + 2 });
        return;
      }
      selectStation(STATIONS.find((s) => s.id === f.properties.id));
      return;
    }

    // Clicked open map: drop a pin and tune to the closest station.
    const near = nearestStation(e.lngLat);
    selectStation(near.station, near.km);
  });

  // ---------- geometry ----------
  function distanceKm(a, b) {
    const R = 6371;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function nearestStation(lngLat) {
    let best = null;
    let bestKm = Infinity;
    STATIONS.forEach((s) => {
      const km = distanceKm({ lat: lngLat.lat, lng: lngLat.lng }, s);
      if (km < bestKm) { best = s; bestKm = km; }
    });
    return { station: best, km: bestKm };
  }

  // ---------- station card ----------
  function selectStation(station, kmAway) {
    if (!station) return;
    const wasPlaying = playing;
    stop();

    current = station;
    listened = 0;
    played.add(station.id);

    $("cardLocation").textContent = station.label;
    $("cardNum").textContent = `Station #${station.id}`;
    $("cardName").textContent = station.name;
    $("cardMeta").textContent = kmAway > 50
      ? `${station.genre} · closest station, ${Math.round(kmAway).toLocaleString()} km away`
      : station.genre;

    const owned = WF.hasStamp(WF.stampKey(station));
    miniStamp.replaceChildren(WF.stampEl({ label: station.label, ...station.stamp }));
    miniStamp.classList.toggle("locked", !owned);
    miniStamp.classList.remove("pop");
    updateProgress();

    if (map.getLayer("selected")) map.setFilter("selected", ["==", ["get", "id"], station.id]);
    if (pin) pin.remove();
    pin = new maplibregl.Marker({ color: "#b51d1d" }).setLngLat([station.lng, station.lat]).addTo(map);
    map.flyTo({ center: [station.lng, station.lat], zoom: Math.max(map.getZoom(), 2.4), duration: 1400 });

    card.hidden = false;
    $("mapHint").hidden = true;
    sizeCanvas();

    if (wasPlaying) play();
  }

  function closeCard() {
    stop();
    card.hidden = true;
    current = null;
    $("mapHint").hidden = false;
    if (pin) { pin.remove(); pin = null; }
    if (map.getLayer("selected")) map.setFilter("selected", ["==", ["get", "id"], -1]);
  }

  function updateProgress() {
    if (!current) return;
    const owned = WF.hasStamp(WF.stampKey(current));
    if (owned) {
      stampBar.style.width = "100%";
      stampText.textContent = "This stamp is in your passport";
      return;
    }
    const pct = Math.min(100, (listened / LISTEN_SECONDS) * 100);
    stampBar.style.width = pct + "%";
    const left = Math.max(0, Math.ceil(LISTEN_SECONDS - listened));
    stampText.textContent = playing
      ? `Keep listening… ${left}s to earn this stamp`
      : `Listen for ${LISTEN_SECONDS}s to earn this stamp`;
  }

  // ---------- fake playback ----------
  // Real version: audio.src = current.streamUrl (hls.js for .m3u8 streams),
  // count time only between the audio element's "playing" and "pause"/"waiting" events.
  function play() {
    if (!current) return;
    playing = true;
    lastTick = performance.now();
    playBtn.innerHTML = "&#10074;&#10074; Pause";
    $("liveDot").classList.add("on");
    updateProgress();
  }

  function stop() {
    playing = false;
    playBtn.innerHTML = "&#9654; Play";
    $("liveDot").classList.remove("on");
    updateProgress();
  }

  function earnStamp() {
    const stamp = WF.awardStamp(current); // later: POST /api/stamps
    if (!stamp) return;
    miniStamp.classList.remove("locked");
    void miniStamp.offsetWidth; // restart the pop animation
    miniStamp.classList.add("pop");
    updateCoverCount();
    WF.toast(`New stamp! ${stamp.label} was added to your passport`);
  }

  function nextStation() {
    // Stand-in for GET /api/recommend: random station that hasn't been played yet.
    let pool = STATIONS.filter((s) => !played.has(s.id) && s !== current);
    if (!pool.length) {
      played.clear();
      pool = STATIONS.filter((s) => s !== current);
    }
    selectStation(pool[Math.floor(Math.random() * pool.length)]);
  }

  playBtn.addEventListener("click", () => (playing ? stop() : play()));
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
    if (playing && current) {
      const now = performance.now();
      listened += (now - lastTick) / 1000;
      lastTick = now;
      if (!WF.hasStamp(WF.stampKey(current)) && listened >= LISTEN_SECONDS) earnStamp();
      updateProgress();
    }
    level += ((playing ? 1 : 0) - level) * 0.08;
    if (!card.hidden) drawWave(t);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // ---------- passport cover + theme ----------
  function updateCoverCount() {
    const n = WF.getStamps().length;
    $("coverCount").textContent = `${n} stamp${n === 1 ? "" : "s"} collected`;
  }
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
