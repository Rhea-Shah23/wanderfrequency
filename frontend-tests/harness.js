// Loads the real frontend pages (frontend/*.html + js/*.js) into jsdom.
//
// Only the edges are faked:
//   - maplibregl (WebGL map from a CDN) -> FakeMap / FakeMarker below
//   - <canvas> 2D context, <audio>/<video> play/pause/load, matchMedia
//   - fetch (no network; /api/auth/me answers "not logged in" by default)
//   - time: performance.now() and requestAnimationFrame are driven by the test,
//     so "listen for 30 seconds" runs instantly with no sleeps.
// The app's own logic (globe.js, common.js, passport.js) runs unchanged.

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { JSDOM, VirtualConsole } from "jsdom";

const FRONTEND = new URL("../frontend/", import.meta.url);
const read = (path) => readFileSync(new URL(path, FRONTEND), "utf8");

const PAGE_SCRIPT = { "index.html": "js/globe.js", "passport.html": "js/passport.js" };
const FRAME_MS = 250; // exact in binary floating point, so listened time adds up exactly

// Copies values the app hands to MapLibre into this (Node) realm, so tests can
// deepEqual them. Everything passed to these MapLibre calls is plain JSON data.
const plain = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

class FakeMap {
  constructor(options) {
    this.options = options;
    this.handlers = {};
    this.sources = {};
    this.layers = {};
    this.filters = {};
    this.controls = [];
    this.flights = [];
    this.eases = [];
    this.zoom = options.zoom;
    this.hits = [];
    this.canvas = { style: {} };
  }
  on(event, layerOrFn, fn) {
    const layer = typeof layerOrFn === "string" ? layerOrFn : null;
    (this.handlers[event] ||= []).push({ layer, fn: fn || layerOrFn });
    return this;
  }
  once(event, fn) { return this.on(event, fn); }
  fire(event, payload = {}) {
    (this.handlers[event] || []).filter((h) => !h.layer).forEach((h) => h.fn(payload));
  }
  addControl(control, position) { this.controls.push({ control, position }); }
  addSource(id, source) { this.sources[id] = plain(source); }
  addLayer(layer) { this.layers[layer.id] = plain(layer); }
  getLayer(id) { return this.layers[id]; }
  setFilter(id, filter) { this.filters[id] = plain(filter); }
  queryRenderedFeatures() { return this.hits; }
  flyTo(options) { this.flights.push(plain(options)); }
  easeTo(options) { this.eases.push(plain(options)); }
  getZoom() { return this.zoom; }
  getCanvas() { return this.canvas; }
  isStyleLoaded() { return true; }
  setPaintProperty() {}
  setSky() {}
}

class FakeMarker {
  constructor(options) { this.options = options; this.removed = false; FakeMarker.all.push(this); }
  setLngLat(lngLat) { this.lngLat = plain(lngLat); return this; }
  addTo() { return this; }
  remove() { this.removed = true; }
}
FakeMarker.all = [];

function fakeContext2d() {
  return new Proxy({}, { get: (target, key) => (key in target ? target[key] : () => {}) });
}

/**
 * Opens a frontend page.
 *
 * @param {"index.html"|"passport.html"} page
 * @param {object} options
 *   stations    – fixture to use instead of js/data.js (omit to load the real data.js)
 *   demoStamps  – DEMO_STAMPS for the fixture (default [])
 *   query       – e.g. "?fast"
 *   storage     – localStorage contents before the page loads (simulates a reload)
 *   user        – {id, email} for /api/auth/me, or null (default) for logged out
 *   fetch       – optional override: (url, init) => Response-like | Promise
 *   random      – optional () => number used as Math.random
 *   trackReads  – record which station fields the app reads (see stationReads())
 */
export async function openPage(page, options = {}) {
  const { stations, demoStamps = [], query = "", storage = {}, user = null, random } = options;

  // Scripts are evaluated below in page order; drop the <script src> tags so
  // jsdom doesn't try to fetch them (including the MapLibre CDN).
  const html = read(page).replace(/<script\b[^>]*\bsrc=[^>]*><\/script>/g, "");
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (e) => errors.push(e));
  const dom = new JSDOM(html, {
    url: `http://localhost:8000/${page}${query}`,
    runScripts: "outside-only",
    virtualConsole,
  });
  const w = dom.window;

  for (const [key, value] of Object.entries(storage)) w.localStorage.setItem(key, value);

  // ---- controlled time ----
  const clock = { now: 0 };
  let frames = [];
  Object.defineProperty(w.performance, "now", { configurable: true, value: () => clock.now });
  w.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
  if (random) w.Math.random = random;

  // ---- browser APIs jsdom lacks ----
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.HTMLCanvasElement.prototype.getContext = fakeContext2d;
  const media = [];
  w.HTMLMediaElement.prototype.play = function () { media.push(this); this.wfPlayCalled = true; return Promise.resolve(); };
  w.HTMLMediaElement.prototype.pause = function () { this.wfPaused = true; };
  w.HTMLMediaElement.prototype.load = function () {};

  // ---- network ----
  const fetchCalls = [];
  w.fetch = async (url, init) => {
    fetchCalls.push(String(url));
    if (options.fetch) return options.fetch(String(url), init);
    if (String(url) === "/api/auth/me") {
      return user
        ? { ok: true, status: 200, json: async () => user }
        : { ok: false, status: 401, json: async () => ({ detail: "Not logged in" }) };
    }
    throw new TypeError(`network disabled in tests: ${url}`);
  };

  // ---- map library ----
  FakeMarker.all = [];
  w.maplibregl = { Map: FakeMap, Marker: FakeMarker, NavigationControl: class {} };
  let mapInstance = null;
  w.maplibregl.Map = class extends FakeMap { constructor(o) { super(o); mapInstance = this; } };

  // ---- app scripts, in the same order as the page's <script> tags ----
  // Run as separate classic scripts in one context, like <script> tags, so
  // top-level consts (STATIONS, WF) are shared between files.
  const context = dom.getInternalVMContext();
  const run = (source, filename) => new vm.Script(source, { filename }).runInContext(context);
  const stationReads = new Set();
  if (stations && options.trackReads) {
    // Record every property the app reads from a station object.
    w.__wfStationRead = (key) => stationReads.add(key);
    run(`const STATIONS = ${JSON.stringify(stations)}.map((s) => new Proxy(s, {
      get(target, key) { if (typeof key === "string") __wfStationRead(key); return target[key]; },
    }));\nconst DEMO_STAMPS = ${JSON.stringify(demoStamps)};`, "fixture-data.js");
  } else if (stations) {
    run(`const STATIONS = ${JSON.stringify(stations)};\nconst DEMO_STAMPS = ${JSON.stringify(demoStamps)};`, "fixture-data.js");
  } else {
    run(read("js/data.js"), "js/data.js");
  }
  run(read("js/common.js"), "js/common.js");
  run(read(PAGE_SCRIPT[page]), PAGE_SCRIPT[page]);

  if (w.document.readyState === "loading") {
    await new Promise((resolve) => w.document.addEventListener("DOMContentLoaded", resolve, { once: true }));
  }
  await new Promise((resolve) => setImmediate(resolve)); // let loadUser()'s fetch settle

  const $ = (id) => w.document.getElementById(id);
  const visible = (id) => !$(id).hidden;

  /** Advance time by one animation frame. */
  function frame(ms = FRAME_MS) {
    clock.now += ms;
    const due = frames;
    frames = [];
    due.forEach((cb) => cb(clock.now));
  }

  return {
    dom, window: w, document: w.document, $, errors, fetchCalls, media, clock,
    /** Station fields the app has read so far (needs options.trackReads). */
    stationReads: () => [...stationReads].sort(),
    get map() { return mapInstance; },
    markers: () => FakeMarker.all,
    frame,
    /** Let `seconds` of wall-clock time pass, one frame at a time. */
    wait(seconds) { for (let t = 0; t < seconds * 1000; t += FRAME_MS) frame(); },

    // ---- globe page ----
    loadMap() { mapInstance.fire("load"); },
    plotted() { return mapInstance.sources.stations?.data.features ?? []; },
    /** Click a plotted station dot (as MapLibre would report it). */
    clickStation(id) {
      const feature = this.plotted().find((f) => f.properties.id === id);
      if (!feature) throw new Error(`station ${id} is not plotted`);
      const [lng, lat] = feature.geometry.coordinates;
      mapInstance.hits = [{ properties: { ...feature.properties }, geometry: feature.geometry }];
      mapInstance.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng, lat } });
    },
    clickCluster(lng, lat, pointCount = 3) {
      mapInstance.hits = [{ properties: { cluster: true, point_count: pointCount }, geometry: { type: "Point", coordinates: [lng, lat] } }];
      mapInstance.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng, lat } });
    },
    /** Click open map (no dot under the cursor). */
    clickMap(lng, lat) {
      mapInstance.hits = [];
      mapInstance.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng, lat } });
    },
    card() {
      return {
        visible: visible("stationCard"),
        location: $("cardLocation").textContent,
        number: $("cardNum").textContent,
        name: $("cardName").textContent,
        meta: $("cardMeta").textContent,
        playLabel: $("playBtn").textContent.trim(),
        live: $("liveDot").classList.contains("on"),
        stampText: $("stampText").textContent,
        stampProgress: $("stampBar").style.width,
        stampLocked: $("miniStamp").classList.contains("locked"),
      };
    },
    pressPlay() { $("playBtn").click(); },
    pressNext() { $("nextBtn").click(); },
    closeCard() { $("cardClose").click(); },
    audio() { return w.document.querySelector("audio") ?? media.at(-1) ?? null; },
    toast() { return visible("toast") ? $("toast").textContent : null; },
    coverCount() { return $("coverCount").textContent; },

    // ---- shared ----
    storedStamps() { return JSON.parse(w.localStorage.getItem("wf_stamps") ?? "null"); },
    /** localStorage as it would survive a page reload. */
    savedStorage() {
      const out = {};
      for (let i = 0; i < w.localStorage.length; i++) {
        const k = w.localStorage.key(i);
        out[k] = w.localStorage.getItem(k);
      }
      return out;
    },

    // ---- passport page ----
    passport() {
      const labels = (id) => [...$(id).querySelectorAll(".label")].map((l) => l.textContent);
      return {
        stats: $("passportStats").textContent,
        emptyShown: visible("emptyMsg"),
        bookShown: !$("book").hidden,
        stamps: [...labels("pageLeft"), ...labels("pageRight")],
        pageLabel: $("pageLabel").textContent,
      };
    },
    showTab(view) { w.document.querySelector(`.tab[data-view="${view}"]`).click(); },

    close() { w.close(); },
  };
}
