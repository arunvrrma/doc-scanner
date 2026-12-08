// Output and sharing (M7): file names, Share before Download, the privacy wording, photos the
// browser can't open, and each preset's source.
const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { fx, watch, addPhotos, setOptions, createScan } = require('../helpers/app');

const PRIVACY = 'Your photos never leave this device unless you share them.';

/** Replaces Web Share with a recorder. canShare answers `can`; share fails with window.__shareError if set. */
const stubShare = (page, can = true) => page.addInitScript(can => {
  window.__shared = []; window.__canShare = [];
  Navigator.prototype.canShare = function (data) {
    window.__canShare.push((data.files || []).map(f => f.name));
    return can && !!data.files && data.files.length > 0 && data.files.every(f => f instanceof File);
  };
  Navigator.prototype.share = function (data) {
    if (window.__shareError) return Promise.reject(new DOMException('stub', window.__shareError));
    window.__shared.push(data.files.map(f => ({ name: f.name, type: f.type, size: f.size })));
    return Promise.resolve();
  };
}, can);

const noShare = page => page.addInitScript(() => { delete Navigator.prototype.share; delete Navigator.prototype.canShare; });

const scanned = page => page.waitForFunction(() => !document.getElementById('result').hidden && document.querySelector('#resFiles a') && !document.getElementById('busy').classList.contains('on'), null, { timeout: 300_000 });

test.describe('file names', () => {
  // 01:00 in India is still the day before in UTC: the name must use the local date.
  test.use({ timezoneId: 'Asia/Kolkata' });
  test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date('2026-12-08T01:00:00+05:30')); });

  test('<preset>-<YYYY-MM-DD>.<ext>, in the local date', async ({ page }, info) => {
    await page.goto('./');
    await addPhotos(page, ['page1']);
    await setOptions(page, { preset: 'aadhaar', look: 'bw', fmt: 'pdf' });
    const res = await createScan(page, `${info.project.name}-name-default`);
    expect(res.files.map(f => f.name)).toEqual(['aadhaar-2026-12-08.pdf']);
    await expect(page.locator('#fileName')).toHaveValue('aadhaar-2026-12-08');
    await expect(page.locator('label[for=fileName]')).toHaveText('File name');
    await expect(page.locator('#fileExt')).toHaveText('.pdf');
  });

  test('several files are numbered -1, -2', async ({ page }, info) => {
    await page.goto('./');
    await addPhotos(page, ['page1', 'page2']);
    await setOptions(page, { preset: 'k300', look: 'grey', fmt: 'jpg' });
    const res = await createScan(page, `${info.project.name}-name-numbered`);
    expect(res.files.map(f => f.name)).toEqual(['under-300kb-2026-12-08-1.jpg', 'under-300kb-2026-12-08-2.jpg']);
    await expect(page.locator('#fileExt')).toHaveText('-1.jpg … -2.jpg');
  });

  test('the name can be edited before saving, and is made safe', async ({ page }, info) => {
    await page.goto('./');
    await addPhotos(page, ['page1']);
    await setOptions(page, { preset: 'passport', look: 'bw' });
    let res = await createScan(page, `${info.project.name}-name-edited`, { name: 'Ravi passport: page 1/2.PDF' });
    await expect(page.locator('#resFiles a[download]')).toHaveAttribute('download', 'Ravi passport- page 1-2.pdf');
    await expect(page.locator('#resFiles a[download]')).toHaveText('Download Ravi passport- page 1-2.pdf');
    await expect(page.locator('#fileName')).toHaveValue('Ravi passport- page 1-2'); // shown as used
    // WebKit's download manager turns the spaces into underscores when it saves the file
    expect(res.files.map(f => f.name.replace(/_/g, ' '))).toEqual(['Ravi passport- page 1-2.pdf']);

    // nothing usable left: back to the suggested name
    await page.fill('#fileName', ' ..// ');
    await expect(page.locator('#resFiles a[download]')).toHaveAttribute('download', 'passport-2026-12-08.pdf');
    await page.locator('#fileName').blur();
    await expect(page.locator('#fileName')).toHaveValue('passport-2026-12-08');

    // a new scan suggests a fresh name
    await page.click('#go');
    await scanned(page);
    await expect(page.locator('#fileName')).toHaveValue('passport-2026-12-08');
  });
});

test('Share is the primary button when files can be shared, and Download is still offered', async ({ page }, info) => {
  await stubShare(page, true);
  await page.goto('./');
  await addPhotos(page, ['page1']);
  await setOptions(page, { preset: 'passport', look: 'bw' });
  const res = await createScan(page, `${info.project.name}-share`, { name: 'my passport' });

  const share = page.locator('#resFiles > :first-child');
  await expect(share).toHaveId('share');
  await expect(share).toHaveText('Share');
  await expect(share).toHaveClass(/\bprimary\b/);
  expect(await share.evaluate(b => b.tagName + ':' + b.type)).toBe('BUTTON:button');
  const dl = page.locator('#resFiles a[download]');
  await expect(dl).toHaveCount(1);
  await expect(dl).not.toHaveClass(/\bprimary\b/);
  expect((await page.evaluate(() => window.__canShare)).at(-1)).toEqual([expect.stringMatching(/^passport-\d{4}-\d{2}-\d{2}\.pdf$/)]);

  await share.click();
  const shared = await page.evaluate(() => window.__shared);
  expect(shared).toEqual([[{ name: 'my passport.pdf', type: 'application/pdf', size: res.files[0].bytes.length }]]);
  await expect(page.locator('#shareMsg')).toBeHidden();
  await expect(page.locator('#result')).toContainText(PRIVACY);

  // closing the share sheet is not an error; any other failure points to Download
  await page.evaluate(() => { window.__shareError = 'AbortError'; });
  await share.click();
  await expect(page.locator('#shareMsg')).toBeHidden();
  await page.evaluate(() => { window.__shareError = 'NotAllowedError'; });
  await share.click();
  await expect(page.locator('#shareMsg')).toBeVisible();
  await expect(page.locator('#shareMsg')).toContainText('Use Download instead');
});

test('several JPGs are shared together under their names', async ({ page }, info) => {
  await stubShare(page, true);
  await page.goto('./');
  await addPhotos(page, ['page1', 'card-front']);
  await setOptions(page, { preset: 'k300', look: 'grey', fmt: 'jpg' });
  const res = await createScan(page, `${info.project.name}-share-jpgs`, { name: 'marks' });
  await expect(page.locator('#share')).toHaveText('Share 2 files');
  await page.click('#share');
  const shared = await page.evaluate(() => window.__shared);
  expect(shared).toEqual([res.files.map((f, i) => ({ name: `marks-${i + 1}.jpg`, type: 'image/jpeg', size: f.bytes.length }))]);
});

for (const [label, setup] of [['has no Web Share', noShare], ['cannot share these files', page => stubShare(page, false)]]) {
  test(`when the browser ${label}, Download is the primary button`, async ({ page }, info) => {
    await setup(page);
    await page.goto('./');
    await addPhotos(page, ['page1']);
    await setOptions(page, { preset: 'k500', look: 'bw', fmt: 'pdf' });
    const res = await createScan(page, `${info.project.name}-noshare`);
    expect(res.files).toHaveLength(1);
    await expect(page.locator('#share')).toHaveCount(0);
    await expect(page.locator('#resFiles a[download]')).toHaveClass(/\bprimary\b/);
  });
}

test('the privacy sentence is on the page', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('header')).toContainText(PRIVACY);
  expect(await page.getAttribute('meta[name=description]', 'content')).toContain(PRIVACY);
});

test('a HEIC photo the browser cannot open gets a clear message, and the rest are added', async ({ page }) => {
  await page.goto('./');
  await page.setInputFiles('#file', [
    { name: 'page1.jpg', mimeType: 'image/jpeg', buffer: fs.readFileSync(fx('page1')) },
    // not a real HEIC: what matters is that the browser can't decode it and the type says HEIC
    { name: 'IMG_0001.HEIC', mimeType: 'image/heic', buffer: Buffer.from('fake heic bytes') },
    { name: 'scan.tiff', mimeType: 'image/tiff', buffer: Buffer.from('fake tiff bytes') },
  ]);
  const msg = page.locator('#msg');
  await expect(msg).toContainText('“IMG_0001.HEIC” is a HEIC photo');
  await expect(msg).toContainText('Most Compatible');
  await expect(msg).toContainText('Could not read “scan.tiff”');
  await expect(msg).toContainText('The other photos were added.');
  await expect(page.locator('#pages .page')).toHaveCount(1);
});

test('a HEIC photo is recognised by its extension when the type is missing', async ({ page }) => {
  await page.goto('./');
  await page.setInputFiles('#file', [{ name: 'photo.heif', mimeType: '', buffer: Buffer.from('fake') }]);
  await expect(page.locator('#msg')).toContainText('“photo.heif” is a HEIC photo');
  await expect(page.locator('#msg')).not.toContainText('other photos');
});

test('every preset shows its source and when it was checked, without fetching it', async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL).origin;
  const w = await watch(context, origin);
  await page.goto('./');
  const ids = await page.$$eval('#preset option', os => os.map(o => o.value));
  expect(ids.length).toBeGreaterThan(5);
  for (const id of ids) {
    await page.selectOption('#preset', id);
    const src = page.locator('#presetSource');
    if (['aadhaar', 'passport', 'nta'].includes(id)) {
      await expect(src).toContainText('Source: ');
      await expect(src).toContainText('checked December 2026');
      const a = src.locator('a');
      await expect(a).toHaveCount(1);
      expect(await a.getAttribute('href')).toMatch(/^https:\/\//);
      await expect(a).toHaveAttribute('target', '_blank');
      await expect(a).toHaveAttribute('rel', 'noopener noreferrer');
      await expect(src).toContainText(new URL(await a.getAttribute('href')).hostname);
    } else {
      await expect(src).toContainText('not a portal');
      await expect(src.locator('a')).toHaveCount(0);
    }
  }
  expect(w.outsideOrigin()).toEqual([]);
  expect(await w.cspViolations(page)).toEqual([]);
});
