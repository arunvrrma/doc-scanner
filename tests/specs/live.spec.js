// Smoke test of a deployed copy of the app, run by .github/workflows/pages.yml after every
// deploy (see live.config.js). Skipped unless LIVE_URL is set. It checks that the site
// installs its service worker (the version of this checkout), keeps working offline after a
// reload, makes a scan, and that nothing ever leaves the site's origin.
const { test, expect } = require('@playwright/test');
const { watch, setOptions, createScan } = require('../helpers/app');
const { readSw } = require('../helpers/sw');

const LIVE_URL = process.env.LIVE_URL;
test.skip(!LIVE_URL, 'set LIVE_URL to the deployed site to run the smoke test');

const { version, files } = readSw();

/** A synthetic photo drawn in the page: a fake page of text, skewed, on a dark surface. */
const fakePhoto = page => page.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 1600; c.height = 1200;
  const x = c.getContext('2d');
  x.fillStyle = '#2b2b2b'; x.fillRect(0, 0, c.width, c.height);
  x.translate(800, 600); x.rotate(0.06);
  x.fillStyle = '#fafafa'; x.fillRect(-420, -540, 840, 1080);
  x.fillStyle = '#222';
  for (let i = 0; i < 24; i++) x.fillRect(-360, -480 + i * 40, 200 + ((i * 97) % 480), 14);
  return c.toDataURL('image/jpeg', 0.9).split(',')[1];
});

test('the deployed site works offline and makes no request outside its origin', async ({ page, context }, info) => {
  const origin = new URL(LIVE_URL).origin;
  const w = await watch(context, origin);
  const blocked = [];
  // Fail closed: anything that is not the site's own origin (or an in-page blob/data URL) is aborted and recorded.
  await context.route(u => { const s = u.toString(); return !s.startsWith(origin) && !s.startsWith('blob:') && !s.startsWith('data:'); }, route => { blocked.push(route.request().url()); route.abort(); });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  // First visit: the service worker installs, precaches every file and takes control.
  await page.goto(LIVE_URL);
  await expect(page).toHaveTitle('Scan to A4');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  expect(await page.evaluate(() => caches.keys()), 'the deployed sw.js is this checkout\'s version').toEqual(['scan-a4-' + version]);
  const scope = new URL(LIVE_URL).pathname;
  const cached = await page.evaluate(async c => (await (await caches.open(c)).keys()).map(r => new URL(r.url).pathname), 'scan-a4-' + version);
  for (const f of files) expect(cached).toContain(scope + (f === './' ? '' : f));

  // Offline: reload, add a photo, make a PDF.
  await context.setOffline(true);
  const before = w.requests.length;
  await page.reload();
  await expect(page).toHaveTitle('Scan to A4');
  await expect(page.locator('#preset option').first()).toBeAttached(); // the modules ran
  await page.setInputFiles('#file', { name: 'page.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await fakePhoto(page), 'base64') });
  await page.waitForFunction(() => document.querySelectorAll('#pages .page').length === 1);
  await page.waitForFunction(() => !document.getElementById('busy').classList.contains('on'));
  await setOptions(page, { preset: 'aadhaar', look: 'grey', fmt: 'pdf' });
  const res = await createScan(page, `${info.project.name}-live`);
  expect(res.fits, res.info).toBe(true);
  expect(res.files).toHaveLength(1);
  expect(res.files[0].bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');

  // While offline, every request was for the site itself or an in-page blob.
  expect(w.requests.slice(before).filter(u => !u.startsWith('blob:') && !u.startsWith(origin))).toEqual([]);
  // And at no point did anything leave the origin.
  expect(blocked).toEqual([]);
  expect(w.outsideOrigin()).toEqual([]);
  expect(await w.cspViolations(page)).toEqual([]);
  expect(errors).toEqual([]);
});
