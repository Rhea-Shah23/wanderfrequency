// Contract: does the API send every station field the frontend uses?
//
// fixtures/stations_points.json is the real GET /api/stations/points response
// for the backend pipeline test's catalog. server/tests/test_station_pipeline.py
// fails if the endpoint stops matching it, so this file always reflects the
// API's real shape.
//
// Which fields the frontend uses isn't hand-listed: the globe runs its real
// flows (plot, select by dot and by nearest click, play to a stamp, next
// station) on fixture stations wrapped in a Proxy that records each read.
// When globe.js starts reading a new field (e.g. streamUrl once real audio
// ships), this test picks it up automatically.
//
// When the globe is wired to the API through a mapping function, run the API
// stations through that function in apiStations() below, so this test checks
// the mapped shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openPage } from "./harness.js";
import { STATIONS } from "./fixtures.js";

const apiResponse = JSON.parse(readFileSync(new URL("../fixtures/stations_points.json", import.meta.url), "utf8"));
const apiStations = () => apiResponse.stations; // no frontend mapping exists yet

async function fieldsTheGlobeReads(t) {
  const page = await openPage("index.html", { stations: STATIONS, trackReads: true, query: "?fast", random: () => 0 });
  t.after(() => page.close());
  page.loadMap();
  page.clickStation(1);
  page.clickMap(3.0, 6.0); // nearest-station path
  page.pressPlay();
  page.wait(5); // earn a stamp (fast mode)
  page.pressNext();
  return page.stationReads();
}

test("the shared API fixture is a non-empty list of stations", () => {
  assert.ok(Array.isArray(apiStations()) && apiStations().length > 0);
});

// DEFECT (contract): the frontend and API disagree on the station shape.
// Today the globe needs lat/lng/label/city/genre/stamp; the API sends
// latitude/longitude/country/genres and no label, city or stamp style.
// Fix with a mapping function in the frontend, extra API fields, or both.
test("every station field the globe reads is provided by the API", async (t) => {
  const reads = await fieldsTheGlobeReads(t);
  assert.ok(reads.includes("id") && reads.includes("name"), `sanity: tracked reads ${reads}`);

  const missing = reads.filter((field) => apiStations().some((s) => !(field in s)));
  assert.deepEqual(missing, [], `globe reads fields the API doesn't send: ${missing.join(", ")}`);
});

test("the globe can plot, select and stamp the stations the API returns",
  { todo: "globe isn't wired to the API yet; see the contract test above" }, async (t) => {
    const page = await openPage("index.html", { stations: apiStations(), query: "?fast" });
    t.after(() => page.close());
    page.loadMap();
    const first = apiStations()[0];
    const f = page.plotted().find((x) => x.properties.id === first.id);
    assert.deepEqual(f?.geometry.coordinates, [first.longitude, first.latitude]);
    page.clickStation(first.id);
    assert.equal(page.card().name, first.name);
    page.pressPlay();
    page.wait(5);
    assert.equal(page.storedStamps()?.length, 1);
  });
