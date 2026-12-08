// The worker pipeline (M2): progress and Cancel, unreadable photos skipped, previews from
// the output, rotation, and the quad maths the worker relies on.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { fx, watch, addPhotos, setOptions, createScan, pdfFacts, pdfImageSizes } = require('../helpers/app');

/** Collects every text the busy overlay shows. */
const recordBusy = page => page.addInitScript(() => {
  window.__busy = [];
  addEventListener('DOMContentLoaded', () => new MutationObserver(() => {
    const t = document.getElementById('busyText').textContent;
    if (window.__busy[window.__busy.length - 1] !== t) window.__busy.push(t);
  }).observe(document.getElementById('busyText'), { childList: true, characterData: true, subtree: true }));
});

test('shows page progress, cancels, and scans again after a cancel', async ({ page, context, baseURL }, info) => {
  const w = await watch(context, new URL(baseURL).origin);
  await recordBusy(page);
  await page.goto('./');
  const photos = ['page1', 'page2', 'page1', 'page2', 'page1', 'page2'];
  await addPhotos(page, photos);
  await setOptions(page, { preset: 'best', look: 'colour', fmt: 'pdf' });

  await page.click('#go');
  await expect(page.locator('#cancel')).toBeVisible();
  await page.waitForFunction(() => /^Page [2-5] of 6/.test(document.getElementById('busyText').textContent), null, { polling: 'raf' });
  await page.click('#cancel');
  await expect(page.locator('#busy')).not.toHaveClass(/\bon\b/);
  await expect(page.locator('#result')).toBeHidden();

  await page.evaluate(() => { window.__busy = []; });
  const res = await createScan(page, `${info.project.name}-after-cancel`);
  expect(res.fits, res.info).toBe(true);
  expect(pdfFacts(res.files[0].bytes).pages).toBe(6);
  const seen = await page.evaluate(() => window.__busy);
  for (let i = 2; i <= 6; i++) expect(seen).toContain(`Page ${i} of 6`);
  expect(await w.cspViolations(page)).toEqual([]);
});

test('an unreadable photo is skipped with its name, and the rest are added', async ({ page }, info) => {
  await page.goto('./');
  const photo = name => ({ name: `${name}.jpg`, mimeType: 'image/jpeg', buffer: fs.readFileSync(fx(name)) });
  await page.setInputFiles('#file', [
    photo('page1'),
    { name: 'broken-photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('this is not a JPEG') },
    photo('card-front'),
  ]);
  await expect(page.locator('#msg')).toContainText('broken-photo.jpg');
  await expect(page.locator('#msg')).toContainText('skipped');
  await expect(page.locator('#pages .page')).toHaveCount(2);
  await expect(page.locator('#busy')).not.toHaveClass(/\bon\b/);

  await setOptions(page, { preset: 'aadhaar', look: 'grey', fmt: 'pdf' });
  const res = await createScan(page, `${info.project.name}-skipped`);
  expect(res.fits, res.info).toBe(true);
  expect(pdfFacts(res.files[0].bytes).pages).toBe(2);
});

test('previews are small images of the output, one per page', async ({ page }, info) => {
  await page.goto('./');
  await addPhotos(page, ['page1', 'page2']);
  await setOptions(page, { preset: 'k300', look: 'bw', fmt: 'pdf' });
  await createScan(page, `${info.project.name}-previews`);
  const imgs = page.locator('#resPreview img');
  await expect(imgs).toHaveCount(2);
  const sizes = await imgs.evaluateAll(els => Promise.all(els.map(async im => { await im.decode(); return [im.src.slice(0, 5), im.naturalWidth, im.naturalHeight]; })));
  for (const [scheme, wd, ht] of sizes) {
    expect(scheme).toBe('blob:');
    expect(wd).toBe(520);
    expect(ht).toBe(Math.round(297 * 520 / 210));
  }
});

test('a page rotated in the corner editor comes out turned', async ({ page }, info) => {
  await page.goto('./');
  await addPhotos(page, ['card-front']);
  await setOptions(page, { preset: 'k200', look: 'bw', fmt: 'pdf', fit: 'keep', orient: 'auto' });
  const before = await createScan(page, `${info.project.name}-unrotated`);
  const [w0, h0] = pdfImageSizes(before.files[0].bytes)[0];
  expect(w0).toBeGreaterThan(h0); // a card lies landscape

  const thumb = page.locator('#pages .page canvas');
  const dims = () => thumb.evaluate(c => [c.width, c.height]);
  const [tw, th] = await dims();
  await page.click('#pages .page button:has-text("Corners")');
  await expect(page.locator('#editor')).toHaveClass(/\bon\b/);
  await page.click('#edRot');
  await page.click('#edDone');
  await expect(page.locator('#editor')).not.toHaveClass(/\bon\b/);
  expect(await dims()).toEqual([th, tw]);

  const after = await createScan(page, `${info.project.name}-rotated`);
  const facts = pdfFacts(after.files[0].bytes);
  expect(facts.mediaBoxes).toEqual(['0 0 595.28 841.89']); // now portrait
  const [w1, h1] = pdfImageSizes(after.files[0].bytes)[0];
  expect(Math.abs(w1 - h0)).toBeLessThanOrEqual(2);
  expect(Math.abs(h1 - w0)).toBeLessThanOrEqual(2);
});

test('quads turn and unturn exactly', async ({ page }) => {
  await page.goto('./');
  const bad = await page.evaluate(async () => {
    const g = await import('./js/geometry.js');
    const out = [];
    const W = 3200, H = 2400, q = [[310.5, 220.25], [2900, 180], [3010.75, 2200], [250, 2333]];
    for (let rot = 0; rot < 4; rot++) {
      const t = g.turnQuad(q, rot, W, H);
      const back = g.unturnQuad(t, rot, W, H);
      // turning relabels the corners; unturning keeps the labels, so compare as point sets
      const key = p => p.map(v => v.toFixed(6)).join(',');
      if (JSON.stringify(back.map(key).sort()) !== JSON.stringify(q.map(key).sort())) out.push(`rot ${rot}: ${JSON.stringify(back)}`);
      const [tw, th] = g.turnedSize(W, H, rot);
      if (t.some(([x, y]) => x < 0 || y < 0 || x > tw || y > th)) out.push(`rot ${rot}: outside the turned image`);
    }
    if (!g.isConvex(q) || g.isConvex([[0, 0], [10, 0], [2, 2], [0, 10]])) out.push('isConvex');
    return out;
  });
  expect(bad).toEqual([]);
});
