// Installed or not, once loaded the app works with no network: reload, import, scan, download.
const { test, expect } = require('@playwright/test');
const { watch, addPhotos, setOptions, createScan } = require('../helpers/app');

test('offline: reload, scan and download', async ({ page, context, baseURL }, info) => {
  const w = await watch(context, new URL(baseURL).origin);
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller); // claimed on the first visit
  expect(await page.evaluate(() => caches.keys())).toEqual(['scan-a4-v1']);

  await context.setOffline(true);
  const before = w.requests.length;
  await page.reload();
  await expect(page).toHaveTitle('Scan to A4');

  await addPhotos(page, ['page1', 'card-front']);
  await setOptions(page, { preset: 'aadhaar', look: 'grey', fmt: 'pdf' });
  const res = await createScan(page, `${info.project.name}-offline`);
  expect(res.fits, res.info).toBe(true);
  expect(res.files[0].bytes.length).toBeGreaterThan(1000);

  // every request made while offline was for the app's own origin or an in-page blob
  expect(w.requests.slice(before).filter(u => !u.startsWith('blob:') && !u.startsWith(new URL(baseURL).origin))).toEqual([]);
  expect(await w.cspViolations(page)).toEqual([]);
});

test('the service worker precaches every file named in its FILES list', async ({ page, request }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cached = await page.evaluate(async () => (await (await caches.open('scan-a4-v1')).keys()).map(r => new URL(r.url).pathname));
  const sw = await (await request.get('sw.js')).text();
  const files = JSON.parse(sw.match(/const FILES = (\[.*\]);/)[1]);
  expect(files.length).toBeGreaterThan(5);
  for (const f of files) expect(cached).toContain('/' + (f === './' ? '' : f));
});
