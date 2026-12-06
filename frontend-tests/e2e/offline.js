// Keeps browser tests off the internet.
//   - MapLibre JS/CSS (normally unpkg)  -> served from node_modules/maplibre-gl
//   - demotiles TileJSON + tiles         -> a stub source with empty tiles
//     (the globe draws ocean only; station dots are our own GeoJSON layer)
//   - station stream URLs                -> a short generated WAV tone
//   - Google Fonts                       -> aborted (system font fallback)
//   - anything else off localhost        -> aborted and recorded in `unexpected`
import { readFileSync } from "node:fs";
import { test as base, expect } from "@playwright/test";

const lib = (file) => readFileSync(new URL(`../node_modules/maplibre-gl/dist/${file}`, import.meta.url));
const MAPLIBRE_JS = lib("maplibre-gl.js");
const MAPLIBRE_CSS = lib("maplibre-gl.css");

const TILEJSON = JSON.stringify({
  tilejson: "2.2.0",
  tiles: ["https://demotiles.maplibre.org/tiles/{z}/{x}/{y}.pbf"],
  minzoom: 0,
  maxzoom: 6,
});

/** 2 s, 440 Hz, 8 kHz mono 16-bit PCM WAV. */
function toneWav(seconds = 2, rate = 8000) {
  const n = seconds * rate;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return buf;
}
const TONE = toneWav();

export const STREAM_HOSTS = ["example.com", "streams.test"];

export async function goOffline(page, { blockMapLibrary = false } = {}) {
  const unexpected = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return route.continue();
    if (url.hostname === "unpkg.com" && url.pathname.includes("maplibre-gl")) {
      if (blockMapLibrary) return route.abort("connectionfailed");
      const css = url.pathname.endsWith(".css");
      return route.fulfill({ contentType: css ? "text/css" : "text/javascript", body: css ? MAPLIBRE_CSS : MAPLIBRE_JS });
    }
    if (url.hostname === "demotiles.maplibre.org") {
      return url.pathname.endsWith("tiles.json")
        ? route.fulfill({ contentType: "application/json", body: TILEJSON })
        : route.fulfill({ contentType: "application/x-protobuf", body: Buffer.alloc(0) });
    }
    if (STREAM_HOSTS.includes(url.hostname)) return route.fulfill({ contentType: "audio/wav", body: TONE });
    if (url.hostname.endsWith("googleapis.com") || url.hostname.endsWith("gstatic.com")) return route.abort();
    unexpected.push(url.href);
    return route.abort();
  });
  return unexpected;
}

/** `test` with an offline page and a list of uncaught page errors. */
export const test = base.extend({
  pageErrors: async ({ page }, use) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await use(errors);
  },
  noNetwork: [async ({ page }, use) => {
    const unexpected = await goOffline(page);
    await use(unexpected);
    expect(unexpected, "requests to hosts the tests don't stub").toEqual([]);
  }, { auto: true }],
});
export { expect };
