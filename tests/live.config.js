// Smoke test of a deployed copy of the app, such as the published site:
//
//   LIVE_URL=https://arunvrrma.github.io/doc-scanner/ npx playwright test --config=live.config.js
//
// It runs nothing locally (no web server, no fixtures), and the default config does not pick
// it up. .github/workflows/pages.yml runs it after every deploy.
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './specs',
  testMatch: /live\.spec\.js/,
  outputDir: './test-results',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: { acceptDownloads: true, viewport: { width: 412, height: 900 } },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 412, height: 900 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 412, height: 900 } } },
  ],
});
