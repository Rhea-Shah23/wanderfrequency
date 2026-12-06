// Real-browser smoke tests for frontend/ (WebGL map, real localStorage, media).
// Run: npm run e2e   (first time: npx playwright install chromium)
// To use an installed Google Chrome instead of Playwright's Chromium:
//   PW_CHANNEL=chrome npm run e2e
import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
const channel = process.env.PW_CHANNEL || undefined;
const launchOptions = {
  // Headless WebGL for MapLibre, and let <audio> start without a real speaker.
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"],
};

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.spec.js",
  fullyParallel: true,
  // Each test renders a software-WebGL globe; more workers than this starves
  // the CPU and makes map animations (and so the tests) slow and erratic.
  workers: 2,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure" },
  webServer: {
    command: "node e2e/server.js",
    url: `http://127.0.0.1:${PORT}/index.html`,
    env: { PORT: String(PORT) },
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel, launchOptions } },
    { name: "mobile", use: { ...devices["Pixel 7"], channel, launchOptions } },
  ],
});
