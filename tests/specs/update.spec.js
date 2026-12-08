// A new service worker version shows "An update is ready", and only reloads when asked.
// The first install never prompts and never reloads. Serves a temporary copy of the app so
// the test can bump VERSION without touching the repo.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { serveCopy } = require('../helpers/server');
const { readSw } = require('../helpers/sw');

const { version: VERSION } = readSw();
const NEXT = VERSION + '-next';

const bump = dir => {
  const swPath = path.join(dir, 'sw.js');
  fs.writeFileSync(swPath, fs.readFileSync(swPath, 'utf8').replace(/const VERSION = '[^']+'/, `const VERSION = '${NEXT}'`));
};
const controlled = page => page.waitForFunction(() => !!navigator.serviceWorker.controller);
const onlyCache = (page, name) => page.waitForFunction(async c => (await caches.keys()).join() === c, 'scan-a4-' + name, { timeout: 30_000 });

/** Opens the copy twice (first install, then a later visit) and returns how often it loaded. */
async function install(page, site) {
  let loads = 0;
  page.on('load', () => loads++);
  await page.goto(site.url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await controlled(page); // claimed on the first visit...
  await page.waitForTimeout(500);
  expect(loads, 'the first install must not reload the page').toBe(1); // ...without a reload
  await expect(page.locator('#update')).toBeHidden(); // and without a prompt

  await page.reload(); // a later visit: the page is now controlled from the start
  await controlled(page);
  await expect(page.locator('#update')).toBeHidden();
}

test('update prompt appears for a new version and reloads on request', async ({ page }, info) => {
  const dir = info.outputPath('site');
  const site = await serveCopy(dir);
  try {
    await install(page, site);

    bump(dir);
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
    await expect(page.locator('#update')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#update')).toContainText('An update is ready');
    expect(await page.evaluate(() => caches.keys())).toContain('scan-a4-' + VERSION); // old version still serving

    await Promise.all([page.waitForEvent('load'), page.click('#updateBtn')]);
    await onlyCache(page, NEXT);
    await expect(page.locator('#update')).toBeHidden();
  } finally {
    await site.close();
  }
});

test('coming back to the app looks for an update, and a waiting one is offered on the next visit', async ({ page }, info) => {
  const dir = info.outputPath('site');
  const site = await serveCopy(dir);
  try {
    await install(page, site);

    bump(dir);
    // the app asks for an update when it becomes visible again (a resumed home-screen app)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.locator('#update')).toBeVisible({ timeout: 30_000 });

    // not taken up now: on the next visit the waiting version is offered again
    await page.reload();
    await controlled(page);
    await expect(page.locator('#update')).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => caches.keys())).toContain('scan-a4-' + VERSION);

    await Promise.all([page.waitForEvent('load'), page.click('#updateBtn')]);
    await onlyCache(page, NEXT);
    await expect(page.locator('#update')).toBeHidden();
  } finally {
    await site.close();
  }
});
