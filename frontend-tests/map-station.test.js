// Map -> station: what gets plotted, and which station a click surfaces.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openPage } from "./harness.js";
import { STATIONS, byId, variant } from "./fixtures.js";

async function globe(t, options = {}) {
  const page = await openPage("index.html", { stations: STATIONS, ...options });
  t.after(() => page.close());
  page.loadMap();
  return page;
}

test("every station is plotted once at its own [lng, lat] with its id", async (t) => {
  const page = await globe(t);
  const plotted = page.plotted();
  assert.equal(plotted.length, STATIONS.length);
  for (const s of STATIONS) {
    const f = plotted.find((x) => x.properties.id === s.id);
    assert.deepEqual(f.geometry.coordinates, [s.lng, s.lat], `station ${s.id}`);
  }
});

test("clicking a plotted station shows that station's details on the card", async (t) => {
  const page = await globe(t);
  assert.equal(page.card().visible, false);

  page.clickStation(2);

  const card = page.card();
  assert.equal(card.visible, true);
  assert.equal(card.name, "Spree Techno Funk");
  assert.equal(card.location, "Berlin, Germany");
  assert.equal(card.number, "Station #2");
  assert.equal(card.meta, "Techno");
  assert.equal(page.$("mapHint").hidden, true);
});

test("clicking a station highlights it, drops a pin there and flies to it", async (t) => {
  const page = await globe(t);
  page.clickStation(3);
  assert.deepEqual(page.map.filters.selected, ["==", ["get", "id"], 3]);
  const pin = page.markers().at(-1);
  assert.deepEqual(pin.lngLat, [3.38, 6.52]);
  assert.deepEqual(page.map.flights.at(-1).center, [3.38, 6.52]);
});

test("selecting a second station replaces the first: one pin, new details", async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.clickStation(4);
  assert.equal(page.card().name, "Lakefront Jazz");
  const live = page.markers().filter((m) => !m.removed);
  assert.equal(live.length, 1);
  assert.deepEqual(live[0].lngLat, [-87.63, 41.88]);
});

test("clicking a cluster zooms in by 2 and does not select a station", async (t) => {
  const page = await globe(t);
  page.clickCluster(139.7, 35.7);
  assert.deepEqual(page.map.eases.at(-1), { center: [139.7, 35.7], zoom: page.map.getZoom() + 2 });
  assert.equal(page.card().visible, false);
});

test("clicking open map tunes to the nearest station and says how far away it is", async (t) => {
  const page = await globe(t);
  page.clickMap(3.0, 6.0); // ~70 km from Lagos, thousands from the rest
  const card = page.card();
  assert.equal(card.name, "Lagos Groove");
  assert.match(card.meta, /^Afrobeats · closest station, \d+ km away$/);
});

test("a click right on top of a station's location shows just its genre", async (t) => {
  const page = await globe(t);
  page.clickMap(13.41, 52.52); // under 50 km from Berlin
  assert.equal(page.card().name, "Spree Techno Funk");
  assert.equal(page.card().meta, "Techno");
});

test("a click before the map's layers have loaded still tunes to the nearest station", async (t) => {
  const page = await openPage("index.html", { stations: STATIONS });
  t.after(() => page.close());
  page.clickMap(-87.0, 42.0); // map 'load' never fired
  assert.equal(page.card().name, "Lakefront Jazz");
});

test("a click on a feature whose station is no longer in the list is ignored", async (t) => {
  const page = await globe(t);
  page.map.hits = [{ properties: { id: 999 }, geometry: { type: "Point", coordinates: [0, 0] } }];
  page.map.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng: 0, lat: 0 } });
  assert.equal(page.card().visible, false);
});

test("with no stations, clicking the map shows no card and keeps the hint", async (t) => {
  const page = await globe(t, { stations: [] });
  assert.equal(page.plotted().length, 0);
  page.clickMap(0, 0);
  assert.equal(page.card().visible, false);
  assert.equal(page.$("mapHint").hidden, false);
});

// DEFECT: the backend treats missing (null) coordinates and (0, 0) "null island"
// as "no location" (scripts/radio_browser_spike.py has_coords, app/import_stations.py).
// The globe plots a null-coordinate station and its distance maths reads null as 0,
// so it can be picked as the "nearest station" for a click off West Africa.
test("a station without coordinates is neither plotted nor chosen as nearest", async (t) => {
  const noCoords = variant(2, { id: 20, name: "Nowhere FM", lat: null, lng: null });
  const page = await globe(t, { stations: [byId(3), noCoords] });

  assert.deepEqual(page.plotted().map((f) => f.properties.id), [3], "only stations with a location are plotted");
  page.clickMap(1.0, 1.0);
  assert.equal(page.card().name, "Lagos Groove");
});

// DEFECT: GET /api/stations/points (and the importer) send no city, no `label`
// and no `stamp` style. Selecting such a station throws inside selectStation
// (WF.stampEl reads label.split / color.replace), so the card never opens.
test("a station with only API fields (no label or stamp style) can still be selected", async (t) => {
  const apiShaped = variant(2, { label: undefined, city: undefined, stamp: undefined });
  const page = await globe(t, { stations: [apiShaped] });

  assert.doesNotThrow(() => page.clickStation(2));
  assert.equal(page.card().visible, true);
  assert.equal(page.card().name, "Spree Techno Funk");
});

// DEFECT (minor): when you click open map and land on a station with no genre,
// the card reads "undefined · closest station, N km away". (Clicking the dot
// itself shows an empty line, which is fine.)
test("a station with no genre does not show 'undefined' on the card", async (t) => {
  const page = await globe(t, { stations: [variant(3, { genre: undefined })] });
  page.clickStation(3);
  assert.equal(page.card().visible, true);
  assert.doesNotMatch(page.card().meta, /undefined/, "clicked the dot");

  page.clickMap(10, 10); // ~825 km away, so the card adds the distance
  assert.equal(page.card().name, "Lagos Groove");
  assert.doesNotMatch(page.card().meta, /undefined/, "clicked open map");
});

// NOT IMPLEMENTED: frontend/README.md says STATIONS will be replaced by
// GET /api/stations/points. Today the list is hard-coded in js/data.js.
test("stations are loaded from GET /api/stations/points", { todo: "globe still uses hard-coded js/data.js" }, async (t) => {
  const page = await globe(t);
  assert.ok(page.fetchCalls.includes("/api/stations/points"));
});

test("a failed station load shows a visible message instead of an empty globe",
  { todo: "no station loading exists yet, so there is no failure state" }, async (t) => {
    const page = await openPage("index.html", {
      stations: STATIONS,
      fetch: async (url) => {
        if (url === "/api/stations/points") return { ok: false, status: 503, json: async () => ({}) };
        return { ok: false, status: 401, json: async () => ({}) };
      },
    });
    t.after(() => page.close());
    page.loadMap();
    await new Promise((r) => setImmediate(r));
    assert.ok(page.plotted().length === 0);
    assert.match(page.document.body.textContent, /couldn.t load stations|try again/i);
  });
