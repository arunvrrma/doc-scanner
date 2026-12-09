// The phone's camera first: "Take photo" / "Take next page" open the camera app through the file
// input on a phone or tablet (a coarse pointer); on a desktop the webcam viewfinder stays the
// main way and the camera app button is hidden. Every added page gets a one-tap corner check
// that never blocks Create scan, and pages the edge detection is not sure about say so.
//
// The tests make the page a phone with a stubbed matchMedia (helpers/app.js asTouch), which
// works the same on Chromium and WebKit; one Chromium test also uses real touch emulation.
// The camera app's file chooser is answered with Playwright's filechooser event.
const { test, expect } = require('@playwright/test');
const { fx, watch, asTouch, confidenceSequence, idle, addPhotos, setOptions, createScan, pdfFacts } = require('../helpers/app');

const btn = (page, name) => page.getByRole('button', { name, exact: true });
const names = page => page.locator('#pages .page canvas').evaluateAll(cs => cs.map(c => c.getAttribute('aria-label').split(', ')[1]));
const status = page => page.locator('#pagesLive');
const box = loc => loc.boundingBox();
const focusedId = page => page.evaluate(() => document.activeElement && document.activeElement.id);
const UNSURE = 'Not sure about the edges — please check';

/** Taps a button that opens the camera app and answers the file chooser with one photo. */
async function takePhoto(page, button, name) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator(button).click();
  const c = await chooser;
  expect(c.isMultiple()).toBe(false); // one photo per tap
  await c.setFiles(fx(name));
}

test.describe('on a desktop (fine pointer)', () => {
  test('the webcam is the main button, and the camera app button is hidden', async ({ page, context, baseURL }) => {
    const w = await watch(context, new URL(baseURL).origin);
    await page.goto('./');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(false);
    await expect(page.locator('#camAppBtn')).toBeHidden();
    await expect(btn(page, 'Take photo')).toHaveCount(0);
    await expect(page.locator('#camBtn')).toHaveText('Take photos with the webcam');
    await expect(page.locator('#camBtn')).toHaveClass(/\bprimary\b/);
    await expect(page.locator('#camBtn')).not.toHaveAttribute('aria-describedby', /./);
    await expect(page.locator('#liveRow')).toBeHidden();
    await expect(page.locator('#addHint')).toContainText('webcam');
    await expect(page.locator('#addHint')).not.toContainText('Take next page');
    // the webcam comes first, then Choose photos
    expect(await page.locator('#addRow > button:visible').evaluateAll(bs => bs.map(b => b.id))).toEqual(['camBtn', 'fileBtn']);

    await addPhotos(page, ['page1']);
    await expect(page.locator('#camAppBtn')).toBeHidden();
    await expect(page.locator('#nextRow')).toBeHidden(); // no camera app to open from there
    expect(await w.cspViolations(page)).toEqual([]);
    expect(w.outsideOrigin()).toEqual([]);
  });
});

test.describe('on a phone or tablet (coarse pointer)', () => {
  test.beforeEach(async ({ page }) => { await asTouch(page); });

  test('Take photo is the main button, the live camera a small extra with its explanation', async ({ page, context, baseURL }) => {
    const w = await watch(context, new URL(baseURL).origin);
    await page.goto('./');
    await expect(page.locator('#camAppBtn')).toBeVisible();
    await expect(page.locator('#camAppBtn')).toHaveText('Take photo');
    await expect(page.locator('#camAppBtn')).toHaveClass(/\bprimary\b/);
    await expect(page.locator('#camFile')).toHaveAttribute('capture', 'environment');
    await expect(page.locator('#camBtn')).toHaveText('Live camera (lower quality)');
    await expect(page.locator('#camBtn')).not.toHaveClass(/\bprimary\b/);
    await expect(page.locator('#camNote')).toBeVisible();
    await expect(page.locator('#camNote')).toContainText('lower quality');
    await expect(page.locator('#camBtn')).toHaveAttribute('aria-describedby', 'camNote');
    await expect(page.locator('#nextRow')).toBeHidden(); // nothing to follow yet
    await expect(page.locator('#addHint')).toContainText('Take next page');
    // Take photo first, then Choose photos, then the live camera: also the Tab order
    expect(await page.locator('#drop button:visible').evaluateAll(bs => bs.map(b => b.id))).toEqual(['camAppBtn', 'fileBtn', 'camBtn']);
    const [a, f, l] = [await box(page.locator('#camAppBtn')), await box(page.locator('#fileBtn')), await box(page.locator('#camBtn'))];
    expect(l.y).toBeGreaterThan(a.y + a.height - 1); // the live camera is under the main buttons
    expect(l.y).toBeGreaterThan(f.y + f.height - 1);
    for (const b of [a, f, l]) { expect(b.width).toBeGreaterThanOrEqual(44); expect(b.height).toBeGreaterThanOrEqual(44); }
    expect(w.outsideOrigin()).toEqual([]);
    expect(await w.cspViolations(page)).toEqual([]);
  });

  test('Take photo, then Take next page at the top and under the list: one tap per page', async ({ page, context, baseURL }, info) => {
    const w = await watch(context, new URL(baseURL).origin);
    await page.goto('./');
    await takePhoto(page, '#camAppBtn', 'page1');
    await expect(page.locator('#pages .page')).toHaveCount(1);
    await idle(page);
    await expect(page.locator('#camAppBtn')).toHaveText('Take next page'); // relabelled
    await expect(page.locator('#nextRow')).toBeVisible();
    await expect(page.locator('#nextBtn')).toHaveText('Take next page');
    await expect(status(page)).toHaveText('Page 1 added. Take next page adds another.');
    expect(await focusedId(page)).toBe('camAppBtn'); // back on the button that was used, ready for the next tap
    await expect(page.locator('#pages .page').first()).toHaveClass(/\bcheck\b/);

    // the button under the list is right below the pages
    const last = await box(page.locator('#pages .page').last()), next = await box(page.locator('#nextBtn'));
    expect(next.y).toBeGreaterThanOrEqual(last.y + last.height - 1);
    expect(next.height).toBeGreaterThanOrEqual(44);
    await takePhoto(page, '#nextBtn', 'page2');
    await expect(page.locator('#pages .page')).toHaveCount(2);
    await idle(page);
    await expect(status(page)).toHaveText('Page 2 added. Take next page adds another.');
    expect(await focusedId(page)).toBe('nextBtn');

    await takePhoto(page, '#camAppBtn', 'card-front');
    await expect(page.locator('#pages .page')).toHaveCount(3);
    await idle(page);
    expect(await names(page)).toEqual(['page1.jpg', 'page2.jpg', 'card-front.jpg']);
    await expect(page.locator('#camAppBtn')).toHaveText('Take next page');

    // nothing was confirmed, and Create scan still works: unchecked pages use their automatic corners
    await expect(page.locator('#pages .page.check')).toHaveCount(3);
    await expect(page.locator('#go')).toBeEnabled();
    await setOptions(page, { preset: 'best', look: 'bw', fmt: 'pdf' });
    const res = await createScan(page, `${info.project.name}-take-next`);
    expect(pdfFacts(res.files[0].bytes).pages).toBe(3);

    // deleting every page brings back the first-photo state
    for (const n of [3, 2, 1]) await btn(page, `Delete page ${n}`).click();
    await expect(page.locator('#camAppBtn')).toHaveText('Take photo');
    await expect(page.locator('#nextRow')).toBeHidden();
    expect(await w.cspViolations(page)).toEqual([]);
    expect(w.outsideOrigin()).toEqual([]);
  });

  test('the live camera is still there as the secondary control, and relabels Take photo too', async ({ page }) => {
    await page.addInitScript(() => {
      MediaDevices.prototype.getUserMedia = () => Promise.reject(new DOMException('blocked', 'NotAllowedError'));
    });
    await page.goto('./');
    await page.click('#camBtn');
    await expect(page.locator('#camHelp')).toBeVisible(); // the viewfinder tried to start
    await page.setInputFiles('#camFile', fx('page1')); // the help's own button feeds the same input
    await expect(page.locator('#pages .page')).toHaveCount(1);
    await expect(page.locator('#camAppBtn')).toHaveText('Take next page');
  });

  test('choosing photos works as before, and each gets the corner check', async ({ page }) => {
    await page.goto('./');
    await addPhotos(page, ['page1', 'page2']);
    await expect(page.locator('#pages .page.check')).toHaveCount(2);
    await expect(status(page)).toHaveText('2 pages added, 2 in all. Take next page adds another.');
    await expect(page.locator('#camAppBtn')).toHaveText('Take next page');
  });

  test('the layout follows the pointer when it changes', async ({ page }) => {
    // a controllable matchMedia in place of the one asTouch installed
    await page.addInitScript(() => {
      const ls = new Set(); let coarse = true; const real = window.matchMedia.bind(window);
      const mql = { get matches() { return coarse; }, media: '(pointer: coarse)', addEventListener: (t, f) => ls.add(f), removeEventListener: (t, f) => ls.delete(f) };
      window.matchMedia = q => (/pointer:\s*coarse/.test(q) ? mql : real(q));
      window.__setCoarse = v => { coarse = v; ls.forEach(f => f({ matches: v })); };
    });
    await page.goto('./');
    await expect(page.locator('#camAppBtn')).toBeVisible();
    await page.evaluate(() => window.__setCoarse(false));
    await expect(page.locator('#camAppBtn')).toBeHidden();
    await expect(page.locator('#camBtn')).toHaveText('Take photos with the webcam');
    await page.evaluate(() => window.__setCoarse(true));
    await expect(page.locator('#camBtn')).toHaveText('Live camera (lower quality)');
  });
});

test.describe('real touch emulation', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "Chromium's touch emulation reports a coarse pointer; WebKit's is not relied on");
  test.use({ hasTouch: true, isMobile: true });
  test('a touch device reports pointer: coarse, and the app shows the phone layout', async ({ page }) => {
    await page.goto('./');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    await expect(page.locator('#camAppBtn')).toBeVisible();
    await expect(page.locator('#camBtn')).toHaveText('Live camera (lower quality)');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#camAppBtn').tap();
    await (await chooser).setFiles(fx('page1'));
    await expect(page.locator('#pages .page')).toHaveCount(1);
  });
});

test.describe('the corner check on every added page', () => {
  test('chosen photos are marked for a check; Create scan does not wait for it', async ({ page }, info) => {
    await page.goto('./');
    await addPhotos(page, ['page1', 'page2', 'card-front']);
    await expect(page.locator('#pages .page.check')).toHaveCount(3);
    await expect(page.locator('#checkBar')).toBeVisible();
    await expect(page.locator('#checkText')).toContainText('3 new pages');
    await expect(page.locator('#pages .page.unsure')).toHaveCount(0); // confident, or no information
    await expect(page.getByText(UNSURE)).toHaveCount(0);
    await btn(page, 'Edges OK on page 2').click();
    await expect(page.locator('#pages .page.check')).toHaveCount(2);
    await btn(page, 'Adjust the edges of page 1').click();
    await page.click('#edDone');
    await expect(page.locator('#pages .page.check')).toHaveCount(1);
    await expect(page.locator('#checkBar')).toBeHidden();

    // one page is still unchecked, and the scan is made anyway
    await setOptions(page, { preset: 'best', look: 'grey', fmt: 'pdf' });
    const res = await createScan(page, `${info.project.name}-unchecked`);
    expect(pdfFacts(res.files[0].bytes).pages).toBe(3);
  });

  test('a page the detection is not sure about says so, and the hint ends with the check', async ({ page }) => {
    await confidenceSequence(page, [false, undefined, true]);
    await page.goto('./');
    await addPhotos(page, ['page1', 'page2', 'card-front']);
    const cards = page.locator('#pages .page');
    await expect(cards.nth(0)).toHaveClass(/\bunsure\b/);
    await expect(cards.nth(0).locator('.unsureNote')).toHaveText(UNSURE);
    await expect(cards.nth(1)).not.toHaveClass(/\bunsure\b/); // undefined counts as confident
    await expect(cards.nth(2)).not.toHaveClass(/\bunsure\b/);
    await expect(page.getByText(UNSURE)).toHaveCount(1);
    await expect(btn(page, 'Edges OK on page 1')).toHaveAttribute('aria-describedby', 'unsure1');
    await expect(page.locator('#unsure1')).toHaveText(UNSURE);
    // highlighted: its own border colour, not the blue of a plain check
    const border = li => li.evaluate(e => getComputedStyle(e).borderTopColor);
    expect(await border(cards.nth(0))).not.toBe(await border(cards.nth(1)));
    await expect(page.locator('#checkText')).toContainText('One page is marked as not sure');
    await expect(status(page)).toHaveText('3 pages added, 3 in all. Not sure about the edges of 1: please check them.');

    await btn(page, 'Edges OK on page 1').click();
    await expect(page.getByText(UNSURE)).toHaveCount(0);
    await expect(cards.nth(0)).not.toHaveClass(/\bunsure\b/);
  });

  test('a single unsure page is announced by name, and the scan still works', async ({ page }, info) => {
    await confidenceSequence(page, [false]);
    await page.goto('./');
    await addPhotos(page, ['page1']);
    await expect(status(page)).toHaveText('Page 1 added. Not sure about its edges: please check them.');
    await expect(page.getByText(UNSURE)).toBeVisible();
    const res = await createScan(page, `${info.project.name}-unsure`);
    expect(pdfFacts(res.files[0].bytes).pages).toBe(1);
  });
});
