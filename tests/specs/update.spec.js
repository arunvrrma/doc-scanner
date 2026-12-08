// A new service worker version shows "An update is ready", and only reloads when asked.
// Serves a temporary copy of the app so the test can bump VERSION without touching the repo.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { serve } = require('../helpers/server');

const ROOT = path.join(__dirname, '..', '..');
const APP_FILES = ['index.html', 'app.css', 'app.js', 'manifest.webmanifest', 'sw.js', 'icons'];

test('update prompt appears for a new version and reloads on request', async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-a4-update-'));
  for (const f of APP_FILES) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  const site = await serve(dir);
  try {
    await page.goto(site.url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await expect(page.locator('#update')).toBeHidden(); // first install: no prompt, no reload

    await page.reload(); // a later visit: the page is now controlled from the start
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);

    const swPath = path.join(dir, 'sw.js');
    fs.writeFileSync(swPath, fs.readFileSync(swPath, 'utf8').replace(/const VERSION = '[^']+'/, "const VERSION = 'v2'"));
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
    await expect(page.locator('#update')).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => caches.keys())).toContain('scan-a4-v1'); // old version still serving

    await Promise.all([page.waitForEvent('load'), page.click('#updateBtn')]);
    await page.waitForFunction(async () => (await caches.keys()).join() === 'scan-a4-v2', null, { timeout: 30_000 });
    await expect(page.locator('#update')).toBeHidden();
  } finally {
    await site.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
