// Playback on the station card.
//
// Today playback is SIMULATED (frontend/js/globe.js play()/stop()): no <audio>
// element exists, no stream URL is ever requested, and "listening" time counts
// from the moment Play is pressed. The first group tests that implemented
// behaviour. The `todo` group encodes the intended behaviour written in
// frontend/README.md ("point an <audio> element at station.streamUrl, count only
// time between `playing` and `pause`/`waiting`, add the 10-second startup
// timeout"); node:test runs them and reports them as TODO, not as failures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openPage } from "./harness.js";
import { STATIONS, byId } from "./fixtures.js";

async function globe(t, options = {}) {
  const page = await openPage("index.html", { stations: STATIONS, ...options });
  t.after(() => page.close());
  page.loadMap();
  return page;
}

const Event = (page, type) => new page.window.Event(type);

// ---------------------------------------------------------------- implemented

test("Play starts the station and Pause stops it", async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  assert.equal(page.card().playLabel, "▶ Play");
  assert.equal(page.card().live, false);

  page.pressPlay();
  assert.equal(page.card().playLabel, "❚❚ Pause");
  assert.equal(page.card().live, true);
  assert.match(page.card().stampText, /^Keep listening… 30s to earn this stamp$/);

  page.pressPlay();
  assert.equal(page.card().playLabel, "▶ Play");
  assert.equal(page.card().live, false);
});

test("listening progress counts down while playing and freezes while paused", async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  page.wait(12);
  assert.equal(page.card().stampText, "Keep listening… 18s to earn this stamp");
  assert.equal(page.card().stampProgress, "40%");

  page.pressPlay(); // pause
  page.wait(60);
  assert.equal(page.card().stampProgress, "40%");
});

test("switching stations while playing keeps playing and restarts progress for the new one", async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  page.wait(20);

  page.clickStation(2);
  const card = page.card();
  assert.equal(card.name, "Spree Techno Funk");
  assert.equal(card.playLabel, "❚❚ Pause");
  assert.equal(card.stampProgress, "0%");
});

test("switching stations while paused does not start playback", async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.clickStation(2);
  assert.equal(page.card().playLabel, "▶ Play");
  page.wait(40);
  assert.equal(page.storedStamps(), null, "nothing earned");
});

test("closing the card (button or Escape) stops playback", async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  page.closeCard();
  assert.equal(page.card().visible, false);
  assert.equal(page.card().live, false);
  assert.equal(page.$("mapHint").hidden, false);

  page.clickStation(2);
  page.pressPlay();
  page.document.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Escape" }));
  assert.equal(page.card().visible, false);
  assert.equal(page.card().live, false);
});

test("'Next station' while playing moves to another station and keeps playing", async (t) => {
  const page = await globe(t, { random: () => 0 });
  page.clickStation(1);
  page.pressPlay();
  page.pressNext();
  assert.notEqual(page.card().name, "Tokyo Jazz Line");
  assert.equal(page.card().playLabel, "❚❚ Pause");
});

// ------------------------------------------------- intended (not implemented)

const NO_AUDIO = "playback is simulated: globe.js has no <audio> element yet";

test("Play hands the selected station's stream URL to an audio element", { todo: NO_AUDIO }, async (t) => {
  const page = await globe(t);
  page.clickStation(2);
  page.pressPlay();
  assert.ok(page.audio(), "an <audio> element exists");
  assert.equal(page.audio().src, byId(2).streamUrl);
});

test("switching stations points the player at the new station's stream", { todo: NO_AUDIO }, async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  page.clickStation(3);
  assert.equal(page.audio()?.src, byId(3).streamUrl);
});

test("listening time only counts after the stream reports 'playing'", { todo: NO_AUDIO }, async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  page.wait(40); // stream never started
  assert.equal(page.storedStamps(), null);
  assert.notEqual(page.card().stampProgress, "100%");
});

test("buffering ('waiting') pauses the listening count until 'playing' again", { todo: NO_AUDIO }, async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  page.audio().dispatchEvent(Event(page, "playing"));
  page.wait(20);
  page.audio().dispatchEvent(Event(page, "waiting"));
  page.wait(20);
  assert.equal(page.storedStamps(), null, "stalled time must not count");
});

test("a stream error shows a visible message, stops playback and awards nothing", { todo: NO_AUDIO }, async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  page.audio().dispatchEvent(Event(page, "error"));
  page.wait(40);
  assert.equal(page.card().live, false);
  assert.equal(page.card().playLabel, "▶ Play");
  assert.match(page.document.body.textContent, /unavailable|can.t play|try another/i);
  assert.equal(page.storedStamps(), null);
});

test("a stream that never starts times out after 10 seconds with a message", { todo: NO_AUDIO }, async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  page.wait(10.25);
  assert.equal(page.card().live, false);
  assert.match(page.document.body.textContent, /unavailable|can.t play|try another/i);
});

test("a late 'error' from the previous station cannot stop the current one", { todo: NO_AUDIO }, async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  const first = page.audio();
  page.clickStation(2);
  const second = page.audio();
  second.dispatchEvent(Event(page, "playing"));
  if (first && first !== second) first.dispatchEvent(Event(page, "error"));
  page.wait(30);
  assert.equal(page.card().name, "Spree Techno Funk");
  assert.equal(page.card().live, true);
  assert.deepEqual(page.storedStamps()?.map((s) => s.key), ["Berlin|Germany"]);
});

test("a late 'playing' from the previous station cannot start counting for it", { todo: NO_AUDIO }, async (t) => {
  const page = await globe(t);
  page.clickStation(1);
  page.pressPlay();
  const first = page.audio();
  page.clickStation(2); // new stream has not started yet
  if (first && first !== page.audio()) first.dispatchEvent(Event(page, "playing"));
  page.wait(40);
  assert.equal(page.storedStamps(), null, "neither station has really played");
});
