// Secondary features that exist in some form today.
//
// Implemented: "Next station" (a stand-in for GET /api/recommend: a random
// station not yet played this session) and the logged-in user menu.
// Not implemented anywhere in the repo: mood recommendations, listening
// history, search (keyword or semantic), sending/receiving stamps or songs.
// Those are listed in QA_HANDOFF.md rather than tested here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openPage } from "./harness.js";
import { STATIONS } from "./fixtures.js";

async function globe(t, options = {}) {
  const page = await openPage("index.html", { stations: STATIONS, ...options });
  t.after(() => page.close());
  page.loadMap();
  return page;
}

test("'Next station' visits every station once before repeating, never the current one", async (t) => {
  const page = await globe(t, { random: () => 0.5 });
  page.clickStation(1);
  const seen = [page.card().number];
  for (let i = 1; i < STATIONS.length; i++) {
    const before = page.card().number;
    page.pressNext();
    assert.notEqual(page.card().number, before, "never re-picks the current station");
    seen.push(page.card().number);
  }
  assert.equal(new Set(seen).size, STATIONS.length, "all stations visited before any repeat");

  // Everything has been played: the list resets, still excluding the current one.
  const last = page.card().number;
  page.pressNext();
  assert.notEqual(page.card().number, last);
});

test("'Next station' with a single station does nothing harmful", async (t) => {
  const page = await globe(t, { stations: [STATIONS[0]] });
  page.clickStation(1);
  assert.doesNotThrow(() => page.pressNext());
  assert.equal(page.card().name, "Tokyo Jazz Line");
});

test("the user menu shows who is logged in (from /api/auth/me)", async (t) => {
  const page = await globe(t, { user: { id: 7, email: "listener@example.test" } });
  assert.equal(page.$("userBtn").textContent.trim(), "listener");
  assert.match(page.$("userMenu").textContent, /Signed in as\s*listener@example\.test/);
});

test("logged out, the user menu offers Log in / Sign up and no Logout", async (t) => {
  const page = await globe(t);
  assert.equal(page.$("userBtn").textContent.trim(), "User");
  assert.match(page.$("userMenu").textContent, /Log in \/ Sign up/);
  assert.doesNotMatch(page.$("userMenu").textContent, /Logout/);
});

test("an unreachable auth API falls back to logged-out instead of breaking the page", async (t) => {
  const page = await globe(t, { fetch: async () => { throw new TypeError("offline"); } });
  assert.equal(page.$("userBtn").textContent.trim(), "User");
  page.clickStation(1); // the globe still works
  assert.equal(page.card().visible, true);
});
