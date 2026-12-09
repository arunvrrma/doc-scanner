const { defineConfig, devices } = require('@playwright/test');

const PORT = Number(process.env.PW_PORT) || 8765;

module.exports = defineConfig({
  testDir: './specs',
  outputDir: './test-results',
  globalSetup: './helpers/global-setup.js',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  workers: process.env.CI ? 2 : 1,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  webServer: {
    command: `node helpers/server.js .. ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !process.env.CI,
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    acceptDownloads: true,
    viewport: { width: 412, height: 900 },
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: /(perf|live)\.spec\.js/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 412, height: 900 },
        launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
      },
    },
    { name: 'webkit', testIgnore: /(perf|live)\.spec\.js/, use: { ...devices['Desktop Safari'], viewport: { width: 412, height: 900 } } },
    // Time and memory of a 10-page scan. Slow, and needs the machine to itself: run it alone,
    // with one worker (CI has a job for it).
    { name: 'perf', testMatch: /perf\.spec\.js/, fullyParallel: false, use: { ...devices['Desktop Chrome'], viewport: { width: 412, height: 900 } } },
  ],
});
