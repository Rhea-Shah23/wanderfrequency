// Passport stamps: when they're earned, how they're shown, and persistence.
//
// Implemented rules (frontend/js/common.js, globe.js, passport.js):
//   * A stamp is earned after LISTEN_SECONDS of playback on one station
//     (30 s; 5 s with ?fast in the URL). Paused time doesn't count.
//   * Stamps are stored per PLACE, keyed "city|country", in localStorage
//     ("wf_stamps"). Each place stamp records the station's genre.
//   * The Genres view is derived: one genre stamp per distinct genre among
//     earned place stamps. There is no separate genre award.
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

async function passportFrom(t, page, options = {}) {
  const p = await openPage("passport.html", { stations: STATIONS, storage: page.savedStorage(), ...options });
  t.after(() => p.close());
  return p;
}

function listenTo(page, id, seconds = 30) {
  page.clickStation(id);
  page.pressPlay();
  page.wait(seconds);
  page.pressPlay(); // pause
}

const genresOf = async (t, page) => {
  const p = await passportFrom(t, page);
  p.showTab("genres");
  return p.passport().stamps;
};

// ------------------------------------------------------------------ threshold

test("selecting a station without playing never earns a stamp", async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.wait(120);
  assert.equal(page.storedStamps(), null);
  assert.equal(page.card().stampText, "Listen for 30s to earn this stamp");
});

test("the stamp is earned at exactly 30 s of playback, not before", async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  page.wait(29.75);
  assert.equal(page.storedStamps(), null);
  page.frame(); // +0.25 s = 30 s
  assert.deepEqual(page.storedStamps().map((s) => s.key), ["Tokyo|Japan"]);
});

test("paused time does not count; playback on either side of a pause adds up", async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  page.wait(20);
  page.pressPlay(); // pause
  page.wait(300);
  page.pressPlay(); // resume
  page.wait(9.75);
  assert.equal(page.storedStamps(), null);
  page.frame();
  assert.equal(page.storedStamps().length, 1);
});

test("listening time does not carry over between stations", async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  page.wait(25);
  page.clickStation(2); // keeps playing, progress restarts
  page.wait(25);
  assert.equal(page.storedStamps(), null, "25 s + 25 s on two stations earns nothing");
  page.wait(5);
  assert.deepEqual(page.storedStamps().map((s) => s.key), ["Berlin|Germany"]);
});

test("?fast lowers the threshold to 5 s (demo mode)", async (t) => {
  const page = await globe(t, { query: "?fast" });
  page.clickStation(3);
  assert.equal(page.card().stampText, "Listen for 5s to earn this stamp");
  page.pressPlay();
  page.wait(5);
  assert.equal(page.storedStamps().length, 1);
});

// ------------------------------------------------------------- earning rules

test("first qualifying listen: stamp, toast, unlocked mini-stamp, cover count", async (t) => {
  const page = await globe(t);
  assert.equal(page.coverCount(), "0 stamps collected");
  page.clickStation(1);
  assert.equal(page.card().stampLocked, true);
  page.pressPlay();
  page.wait(30);

  assert.equal(page.toast(), "New stamp! Tokyo, Japan was added to your passport");
  assert.equal(page.card().stampLocked, false);
  assert.equal(page.card().stampText, "This stamp is in your passport");
  assert.equal(page.coverCount(), "1 stamp collected");
  const [stamp] = page.storedStamps();
  assert.equal(stamp.key, "Tokyo|Japan");
  assert.equal(stamp.label, "Tokyo, Japan");
  assert.equal(stamp.country, "Japan");
  assert.equal(stamp.genre, "Jazz");
});

test("one listen to a new place in a new genre counts for both the place and the genre", async (t) => {
  const page = await globe(t);
  listenTo(page, 1);
  const p = await passportFrom(t, page);
  assert.equal(p.passport().stats, "1 place · 1 country · 1 genre");
  assert.deepEqual(p.passport().stamps, ["Tokyo,Japan"]);
  p.showTab("genres");
  assert.deepEqual(p.passport().stamps, ["Jazz"]);
});

test("replaying an already-stamped station earns nothing new", async (t) => {
  const page = await globe(t);
  listenTo(page, 1);
  page.window.document.getElementById("toast").hidden = true;

  page.clickStation(1);
  assert.equal(page.card().stampText, "This stamp is in your passport");
  page.pressPlay();
  page.wait(60);
  assert.equal(page.storedStamps().length, 1);
  assert.equal(page.toast(), null, "no second 'New stamp!' toast");
});

test("a different station in the same place and an already-earned genre earns nothing", async (t) => {
  const page = await globe(t);
  listenTo(page, 1); // Tokyo / Jazz
  listenTo(page, 6); // Tokyo / Jazz, different station
  assert.equal(page.storedStamps().length, 1);
  assert.deepEqual(await genresOf(t, page), ["Jazz"]);
});

test("a new place in an already-earned genre adds a place stamp but no new genre", async (t) => {
  const page = await globe(t);
  listenTo(page, 1); // Tokyo / Jazz
  listenTo(page, 4); // Chicago / Jazz
  assert.deepEqual(page.storedStamps().map((s) => s.key), ["Tokyo|Japan", "Chicago|USA"]);
  assert.deepEqual(await genresOf(t, page), ["Jazz"]);
});

// DEFECT (design: "a passport stamp on the first qualifying listen to a new genre
// OR region"): stamps are keyed only by city|country, so once Tokyo is stamped,
// a Tokyo station in a genre you've never heard earns no genre stamp. The card
// even says "This stamp is in your passport" before you press Play.
test("a new genre in an already-stamped place still earns the genre", async (t) => {
  const page = await globe(t);
  listenTo(page, 1); // Tokyo / Jazz
  page.clickStation(5); // Tokyo / City Pop
  assert.notEqual(page.card().stampText, "This stamp is in your passport", "City Pop hasn't been earned");
  page.pressPlay();
  page.wait(30);
  assert.deepEqual((await genresOf(t, page)).sort(), ["City Pop", "Jazz"]);
});

// DEFECT (minor): the importer lowercases genres (app/import_stations.py
// normalize_genres), so "Jazz" and "jazz" are the same genre in the backend.
// The passport's Genres view groups by exact text and shows two Jazz stamps.
test("genre stamps ignore letter case ('Jazz' and 'jazz' are one genre)", async (t) => {
  const stations = [byId(1), variant(4, { genre: "jazz" })];
  const page = await globe(t, { stations });
  listenTo(page, 1);
  listenTo(page, 4);
  const p = await passportFrom(t, page, { stations });
  assert.equal(p.passport().stats, "2 places · 2 countries · 1 genre");
});

test("a station with no genre still earns its place, and adds no genre stamp", async (t) => {
  const stations = [variant(3, { genre: undefined })];
  const page = await globe(t, { stations });
  listenTo(page, 3);
  assert.deepEqual(page.storedStamps().map((s) => s.key), ["Lagos|Nigeria"]);
  const p = await passportFrom(t, page, { stations });
  assert.equal(p.passport().stats, "1 place · 1 country · 0 genres");
});

// -------------------------------------------------------- passport + reload

test("an earned stamp appears in the passport and survives a reload", async (t) => {
  const page = await globe(t);
  listenTo(page, 2);

  const p = await passportFrom(t, page);
  assert.equal(p.passport().emptyShown, false);
  assert.deepEqual(p.passport().stamps, ["Berlin,Germany"]);

  // Reload the globe with the same browser storage.
  const again = await openPage("index.html", { stations: STATIONS, storage: page.savedStorage() });
  t.after(() => again.close());
  again.loadMap();
  assert.equal(again.coverCount(), "1 stamp collected");
  again.clickStation(2);
  assert.equal(again.card().stampText, "This stamp is in your passport");
  assert.equal(again.card().stampLocked, false);
});

test("passport pages hold 12 stamps per spread and page forward/back", async (t) => {
  const many = Array.from({ length: 13 }, (_, i) =>
    ({ key: `City${i}|Land${i}`, label: `City${i}, Land${i}`, country: `Land${i}`, genre: "Jazz", shape: "circle", color: "#123456" }));
  const p = await openPage("passport.html", { stations: STATIONS, storage: { wf_stamps: JSON.stringify(many) } });
  t.after(() => p.close());
  assert.equal(p.passport().stamps.length, 12);
  assert.equal(p.passport().pageLabel, "Pages 1–2 of 4");
  assert.equal(p.$("prevBtn").disabled, true);
  p.$("nextBtn").click();
  assert.equal(p.passport().stamps.length, 1);
  assert.equal(p.$("nextBtn").disabled, true);
});

test("'Clear passport' empties it and the empty state persists across reload", async (t) => {
  const page = await globe(t);
  listenTo(page, 1);
  const p = await passportFrom(t, page);
  p.$("clearBtn").click();
  assert.equal(p.passport().emptyShown, true);
  assert.equal(p.passport().bookShown, false);

  const reloaded = await openPage("passport.html", { storage: p.savedStorage() }); // real data.js
  t.after(() => reloaded.close());
  assert.equal(reloaded.passport().emptyShown, true);
});

test("corrupt saved stamps don't break the passport", async (t) => {
  const p = await openPage("passport.html", { stations: STATIONS, storage: { wf_stamps: "{not json" } });
  t.after(() => p.close());
  assert.equal(p.passport().emptyShown, true);
});

// DEFECT (decision needed): js/data.js seeds DEMO_STAMPS (Tokyo, Kyushu, Berlin,
// Juneau, Cancún) for any browser with no saved passport. A new user therefore
// starts with 5 stamps they never earned and cannot earn those places. The
// passport page's own empty state says "No stamps yet ... listen to a station
// for 30 seconds to earn your first one", which is the behaviour asserted here.
test("a brand-new user's passport is empty (real js/data.js, clean storage)", async (t) => {
  const p = await openPage("passport.html"); // real data.js, nothing saved
  t.after(() => p.close());
  assert.equal(p.passport().emptyShown, true);
  assert.deepEqual(p.passport().stamps, []);
});

// NOT IMPLEMENTED: stamps live only in this browser's localStorage. They are not
// saved to the account (no /api/stamps yet), so logging in elsewhere or as
// someone else shows the same browser-local passport.
test("stamps are saved to the logged-in account via /api/stamps",
  { todo: "stamps are localStorage-only; POST /api/stamps does not exist" }, async (t) => {
    const page = await globe(t, { user: { id: 1, email: "a@example.test" } });
    listenTo(page, 1);
    assert.ok(page.fetchCalls.includes("/api/stamps"));
  });
