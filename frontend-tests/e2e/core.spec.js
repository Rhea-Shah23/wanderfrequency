// Real-browser smoke of the core flow: WebGL globe, station dots, card,
// stamp after listening, passport after a real reload. Runs on a desktop and
// a phone-sized viewport (see playwright.config.js). Offline: see offline.js.
//
// test.fail() marks a check for behaviour that doesn't exist yet: it runs,
// is expected to fail, and turns the run red if it starts passing, as a
// reminder to drop the marker.
import { test, expect } from "./offline.js";

/** Centre of the map element: where the globe's centre point is drawn. */
async function mapCentre(page) {
  const box = await page.locator("#map").boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Click the open map at the centre and wait for the pinned station to be flown to the centre. */
async function tuneToCentre(page) {
  const c = await mapCentre(page);
  await page.mouse.click(c.x, c.y);
  await expect(page.locator("#stationCard")).toBeVisible();
  const pin = page.locator(".maplibregl-marker");
  await expect(pin).toHaveCount(1);
  // flyTo ends with the station at the map centre. Wait until the pin is
  // horizontally centred AND hasn't moved since the last sample. (Software
  // WebGL can be slow enough that "not moving" alone happens mid-flight.)
  let last = null;
  await expect.poll(async () => {
    const b = await pin.boundingBox();
    if (!b) return false;
    const now = `${Math.round(b.x)},${Math.round(b.y)}`;
    const done = now === last && Math.abs(b.x + b.width / 2 - c.x) < 2;
    last = now;
    return done;
  }, { timeout: 15_000, intervals: [250] }).toBe(true);
  return c;
}

test("the globe renders in a real browser without script errors", async ({ page, pageErrors }) => {
  await page.goto("/index.html");
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
  await expect(page.locator("#mapHint")).toBeVisible();
  expect(await page.evaluate(() => STATIONS.length)).toBeGreaterThan(0);
  expect(pageErrors).toEqual([]);
});

test("station dots are drawn on the WebGL map and are clickable", async ({ page, pageErrors, isMobile }) => {
  await page.goto("/index.html");
  const c = await tuneToCentre(page);
  const name = await page.locator("#cardName").textContent();
  await expect(page.locator("#cardMeta")).toContainText("closest station");

  // Hovering a dot is the only thing that sets a pointer cursor (globe.js
  // mouseenter on the points/clusters layers), so this proves MapLibre drew the
  // station and hit-tests it. Touch devices have no hover, so desktop only.
  if (!isMobile) {
    const canvas = page.locator("canvas.maplibregl-canvas");
    await expect(async () => {
      await page.mouse.move(c.x + 1, c.y);
      await page.mouse.move(c.x, c.y);
      expect(await canvas.evaluate((el) => el.style.cursor)).toBe("pointer");
    }).toPass({ timeout: 5_000 });
  }

  // Clicking the dot itself re-selects the same station without the distance
  // note. (On phones the card covers this spot; see the next test.)
  if (!isMobile) {
    await page.mouse.click(c.x, c.y);
    await expect(page.locator("#cardName")).toHaveText(name);
    await expect(page.locator("#cardMeta")).not.toContainText("km away");
  }
  expect(pageErrors).toEqual([]);
});

// After a pick, globe.js flies the station to the map centre. If the card
// covers that point, the user can't see (or tap) the station they chose.
test("the selected station is not hidden behind the station card", async ({ page }) => {
  await page.goto("/index.html");
  const c = await tuneToCentre(page);
  const topElement = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    if (el.closest("#stationCard")) return "station card";
    if (el.closest(".maplibregl-marker")) return "pin"; // the red pin marks the station: fine
    return el.tagName.toLowerCase();
  }, c);
  expect(["canvas", "pin"], "what is drawn on top of the selected station").toContain(topElement);
});

test("the station card fits on screen and its controls work", async ({ page }) => {
  await page.goto("/index.html");
  await tuneToCentre(page);
  const card = await page.locator("#stationCard").boundingBox();
  const vp = page.viewportSize();
  expect(card.x).toBeGreaterThanOrEqual(0);
  expect(card.y).toBeGreaterThanOrEqual(0);
  expect(card.x + card.width).toBeLessThanOrEqual(vp.width);
  expect(card.y + card.height).toBeLessThanOrEqual(vp.height);

  await page.locator("#playBtn").click();
  await expect(page.locator("#playBtn")).toContainText("Pause");
  await page.locator("#nextBtn").click();
  await expect(page.locator("#playBtn")).toContainText("Pause");
  await page.locator("#cardClose").click();
  await expect(page.locator("#stationCard")).toBeHidden();
});

test("listening earns a stamp that is in the passport after a real reload", async ({ page }) => {
  // Start from an empty passport (otherwise js/data.js seeds demo stamps, D6).
  await page.goto("/passport.html");
  await page.locator("#clearBtn").click();
  await expect(page.locator("#emptyMsg")).toBeVisible();

  await page.goto("/index.html?fast"); // 5 s threshold
  await tuneToCentre(page);
  const place = (await page.locator("#cardLocation").textContent()).trim();
  await page.locator("#playBtn").click();
  await expect(page.locator("#toast")).toHaveText(`New stamp! ${place} was added to your passport`, { timeout: 15_000 });
  await expect(page.locator("#coverCount")).toHaveText("1 stamp collected");

  await page.goto("/passport.html");
  const label = page.locator("#book .label");
  await expect(label).toHaveCount(1);
  await expect(label).toHaveText(place.replace(", ", ","));
  await page.reload();
  await expect(page.locator("#book .label")).toHaveText(place.replace(", ", ","));
});

test("Play starts real audio for the selected station's stream", async ({ page }) => {
  test.fail(true, "playback is simulated: globe.js creates no <audio> element (QA_HANDOFF.md)");
  await page.goto("/index.html");
  await tuneToCentre(page);
  await page.locator("#playBtn").click();
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll("audio, video")].some((m) => !m.paused && m.currentTime > 0)),
  { timeout: 5_000 }).toBe(true);
});

test("if the map library can't load, the page says so", async ({ page, pageErrors }) => {
  test.fail(true, "no fallback: globe.js throws 'maplibregl is not defined' and the page is a blank map (QA_HANDOFF.md D7)");
  await page.route("https://unpkg.com/**", (route) => route.abort("connectionfailed"));
  await page.goto("/index.html");
  await expect(page.getByText(/couldn.t load the map|map unavailable|try again/i)).toBeVisible({ timeout: 5_000 });
  expect(pageErrors).toEqual([]);
});
