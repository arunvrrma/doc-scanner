// tools/kill-switch-sw.js, deployed over sw.js, deletes the app's caches, unregisters and
// leaves the app loading from the network. Runs on a temporary copy of the app.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { serveCopy } = require('../helpers/server');
const { readSw } = require('../helpers/sw');

const KILL = path.join(__dirname, '..', '..', 'tools', 'kill-switch-sw.js');

test('the kill switch removes the scan-a4 caches and the service worker', async ({ page }, info) => {
  const dir = info.outputPath('site');
  const site = await serveCopy(dir);
  try {
    await page.goto(site.url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.evaluate(() => caches.open('not-ours').then(c => c.put('/x', new Response('x'))));
    expect((await page.evaluate(() => caches.keys())).sort()).toEqual(['not-ours', 'scan-a4-' + readSw().version]);

    fs.copyFileSync(KILL, path.join(dir, 'sw.js'));
    await Promise.all([
      page.waitForEvent('load', { timeout: 30_000 }), // the open window is reloaded
      page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update())),
    ]);

    // the reloaded app registers sw.js (still the kill switch), which removes itself again
    await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistrations()).length === 0
      && !(await caches.keys()).some(k => k.startsWith('scan-a4-')), null, { timeout: 30_000 });
    expect(await page.evaluate(() => caches.keys())).toEqual(['not-ours']);
    await page.reload();
    await expect(page).toHaveTitle('Scan to A4'); // served by the network
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(false);
  } finally {
    await site.close();
  }
});
