// Integration: the release-critical flow across both real pages.
//   open globe -> click a station -> Play -> listen past the threshold ->
//   stamp awarded -> reload -> open passport -> stamp is there.
// Uses globe.js, common.js and passport.js unchanged; only the map library,
// clock and storage hand-off between page loads are simulated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openPage } from "./harness.js";
import { STATIONS, byId } from "./fixtures.js";

test("core flow: select on the map, play 30 s, see the stamp in the passport after reload", async (t) => {
  // 1. Open the globe with a clean browser.
  const globe = await openPage("index.html", { stations: STATIONS });
  t.after(() => globe.close());
  globe.loadMap();
  assert.equal(globe.coverCount(), "0 stamps collected");
  assert.equal(globe.plotted().length, STATIONS.length);

  // 2. Select a plotted station.
  globe.clickStation(3);
  assert.equal(globe.card().name, byId(3).name);
  assert.equal(globe.card().location, "Lagos, Nigeria");

  // 3. Selection alone earns nothing.
  globe.wait(45);
  assert.equal(globe.storedStamps(), null);

  // 4. Play past the threshold.
  globe.pressPlay();
  globe.wait(30);
  assert.equal(globe.toast(), "New stamp! Lagos, Nigeria was added to your passport");
  assert.equal(globe.coverCount(), "1 stamp collected");

  // 5. Keep listening and switch to an already-stamped station: no duplicates.
  globe.clickStation(3);
  globe.pressPlay();
  globe.wait(60);
  assert.equal(globe.storedStamps().length, 1);

  // 6. Open the passport in a fresh page load with the same storage.
  const passport = await openPage("passport.html", { stations: STATIONS, storage: globe.savedStorage() });
  t.after(() => passport.close());
  assert.equal(passport.passport().emptyShown, false);
  assert.deepEqual(passport.passport().stamps, ["Lagos,Nigeria"]);
  assert.equal(passport.passport().stats, "1 place · 1 country · 1 genre");
  passport.showTab("genres");
  assert.deepEqual(passport.passport().stamps, ["Afrobeats"]);

  // 7. Back on a reloaded globe, the station shows as already collected.
  const reloaded = await openPage("index.html", { stations: STATIONS, storage: passport.savedStorage() });
  t.after(() => reloaded.close());
  reloaded.loadMap();
  reloaded.clickStation(3);
  assert.equal(reloaded.card().stampText, "This stamp is in your passport");
});

test("core flow with real audio: stream URL to player, stamp only after audible playback",
  { todo: "playback is simulated: no <audio> element, stream URL is never used" }, async (t) => {
    const globe = await openPage("index.html", { stations: STATIONS });
    t.after(() => globe.close());
    globe.loadMap();
    globe.clickStation(2);
    globe.pressPlay();
    assert.equal(globe.audio()?.src, byId(2).streamUrl);

    globe.wait(30); // stream hasn't reported 'playing' yet
    assert.equal(globe.storedStamps(), null);

    globe.audio().dispatchEvent(new globe.window.Event("playing"));
    globe.wait(30);
    assert.deepEqual(globe.storedStamps().map((s) => s.key), ["Berlin|Germany"]);
  });
