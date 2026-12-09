// Page management (M6): reorder by buttons, keyboard and drag, rotate, delete and undo,
// retake (on a desktop with Chromium's fake camera; on a phone through the camera app's file
// input; and through the file input when the camera is blocked), and confirming the automatic
// corners of added photos.
const { test, expect } = require('@playwright/test');
const { fx, watch, asTouch, idle, addPhotos, setOptions, createScan, pdfFacts, pdfImageSizes } = require('../helpers/app');

/** The file names of the pages, in list order (from each thumbnail's accessible name). */
const names = page => page.locator('#pages .page canvas').evaluateAll(cs => cs.map(c => c.getAttribute('aria-label').split(', ')[1]));
const btn = (page, name) => page.getByRole('button', { name, exact: true });
const focusedLabel = page => page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent);
const status = page => page.locator('#pagesLive');
/** 'port' or 'land' for every image in a PDF, in page order. */
const shapes = buf => pdfImageSizes(buf).map(([w, h]) => (w > h ? 'land' : 'port'));

test('Move earlier and Move later reorder the pages, and the scan follows the order', async ({ page, context, baseURL }, info) => {
  const w = await watch(context, new URL(baseURL).origin);
  await page.goto('./');
  await addPhotos(page, ['page1', 'page2', 'card-front']);
  expect(await names(page)).toEqual(['page1.jpg', 'page2.jpg', 'card-front.jpg']);
  await expect(btn(page, 'Move page 1 earlier')).toBeDisabled();
  await expect(btn(page, 'Move page 3 later')).toBeDisabled();
  await expect(page.locator('#pages .page.check')).toHaveCount(3); // every added photo waits for its one-tap check

  await btn(page, 'Move page 3 earlier').click();
  expect(await names(page)).toEqual(['page1.jpg', 'card-front.jpg', 'page2.jpg']);
  await expect(status(page)).toHaveText('Page 3 is now page 2 of 3.');
  expect(await focusedLabel(page)).toBe('Move page 2 earlier'); // the focus stays on the page

  await btn(page, 'Move page 2 earlier').click();
  expect(await names(page)).toEqual(['card-front.jpg', 'page1.jpg', 'page2.jpg']);
  expect(await focusedLabel(page)).toBe('Move page 1 later'); // earlier is disabled now

  await btn(page, 'Move page 1 later').click();
  expect(await names(page)).toEqual(['page1.jpg', 'card-front.jpg', 'page2.jpg']);
  await expect(page.locator('#pages .page .pnum')).toHaveText(['Page 1', 'Page 2', 'Page 3']);

  await setOptions(page, { preset: 'best', look: 'bw', fmt: 'pdf', fit: 'keep', orient: 'auto' });
  const res = await createScan(page, `${info.project.name}-reorder`);
  expect(shapes(res.files[0].bytes)).toEqual(['port', 'land', 'port']); // the card is page 2
  expect(await w.cspViolations(page)).toEqual([]);
});

test('keyboard: arrow keys, Home and End on the grip, and the move buttons with Enter', async ({ page }) => {
  await page.goto('./');
  await addPhotos(page, ['page1', 'page2', 'card-front']);
  await page.click('#checkAll'); // the checks sit between the grip and the tools: confirm them first
  await expect(page.locator('#pages .page.check')).toHaveCount(0);
  const grip = btn(page, 'Move page 1');
  await expect(grip).toHaveAttribute('aria-describedby', 'gripHelp');
  await expect(page.locator('#gripHelp')).toContainText('arrow keys');
  await grip.focus();

  await page.keyboard.press('ArrowRight');
  expect(await names(page)).toEqual(['page2.jpg', 'page1.jpg', 'card-front.jpg']);
  expect(await focusedLabel(page)).toBe('Move page 2');
  await expect(status(page)).toHaveText('Page 1 is now page 2 of 3.');

  await page.keyboard.press('End');
  expect(await names(page)).toEqual(['page2.jpg', 'card-front.jpg', 'page1.jpg']);
  expect(await focusedLabel(page)).toBe('Move page 3');
  await page.keyboard.press('ArrowDown'); // already last: nothing happens
  expect(await names(page)).toEqual(['page2.jpg', 'card-front.jpg', 'page1.jpg']);

  await page.keyboard.press('Home');
  expect(await names(page)).toEqual(['page1.jpg', 'page2.jpg', 'card-front.jpg']);
  expect(await focusedLabel(page)).toBe('Move page 1');
  await page.keyboard.press('ArrowUp'); // already first
  expect(await names(page)).toEqual(['page1.jpg', 'page2.jpg', 'card-front.jpg']);

  // Tab from the grip: Move earlier is disabled on page 1, so Rotate, then Move later
  await page.keyboard.press('Tab');
  expect(await focusedLabel(page)).toBe('Rotate page 1 clockwise');
  await page.keyboard.press('Tab');
  expect(await focusedLabel(page)).toBe('Move page 1 later');
  await page.keyboard.press('Enter');
  expect(await names(page)).toEqual(['page2.jpg', 'page1.jpg', 'card-front.jpg']);
  expect(await focusedLabel(page)).toBe('Move page 2 later');
  await page.keyboard.press('Space');
  expect(await names(page)).toEqual(['page2.jpg', 'card-front.jpg', 'page1.jpg']);
  expect(await focusedLabel(page)).toBe('Move page 3 earlier'); // later is disabled on the last page
});

test('drag to reorder: by the grip, by the thumbnail with a mouse, and Escape cancels', async ({ page }) => {
  await page.goto('./');
  await addPhotos(page, ['page1', 'page2', 'card-front']);
  await page.locator('#pages').scrollIntoViewIfNeeded();
  const centre = async loc => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const cards = page.locator('#pages .page');

  // the grip of page 1 onto page 3
  let [x0, y0] = await centre(btn(page, 'Move page 1'));
  let [x1, y1] = await centre(cards.nth(2).locator('canvas'));
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 12 });
  await expect(cards.nth(2)).toHaveClass(/\bdragging\b/); // the dragged card follows the pointer
  await page.mouse.up();
  expect(await names(page)).toEqual(['page2.jpg', 'card-front.jpg', 'page1.jpg']);
  await expect(status(page)).toHaveText('Page 1 is now page 3 of 3.');
  await expect(page.locator('#pages .page.dragging')).toHaveCount(0);
  expect(await page.locator('#pages .page').evaluateAll(ls => ls.map(l => l.style.transform))).toEqual(['', '', '']);

  // with a mouse, the thumbnail itself drags: page 3 back to the start
  [x0, y0] = await centre(cards.nth(2).locator('canvas'));
  [x1, y1] = await centre(cards.nth(0).locator('canvas'));
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 12 });
  await page.mouse.up();
  expect(await names(page)).toEqual(['page1.jpg', 'page2.jpg', 'card-front.jpg']);

  // Escape during a drag puts everything back
  [x0, y0] = await centre(btn(page, 'Move page 1'));
  [x1, y1] = await centre(cards.nth(1).locator('canvas'));
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 8 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await names(page)).toEqual(['page1.jpg', 'page2.jpg', 'card-front.jpg']);
  await expect(page.locator('#pages .page.dragging')).toHaveCount(0);
});

test('Rotate turns a page a quarter turn clockwise, in the thumbnail and the scan', async ({ page }, info) => {
  await page.goto('./');
  await addPhotos(page, ['card-front']);
  await setOptions(page, { preset: 'k200', look: 'bw', fmt: 'pdf', fit: 'keep', orient: 'auto' });
  const before = await createScan(page, `${info.project.name}-rotate-0`);
  const [w0, h0] = pdfImageSizes(before.files[0].bytes)[0];
  expect(w0).toBeGreaterThan(h0); // a card lies landscape

  const thumb = page.locator('#pages .page canvas');
  const dims = () => thumb.evaluate(c => [c.width, c.height]);
  const [tw, th] = await dims();
  await btn(page, 'Rotate page 1 clockwise').click();
  expect(await dims()).toEqual([th, tw]);
  await expect(status(page)).toHaveText('Page 1 rotated a quarter turn clockwise.');
  expect(await focusedLabel(page)).toBe('Rotate page 1 clockwise');

  const turned = await createScan(page, `${info.project.name}-rotate-1`);
  expect(pdfFacts(turned.files[0].bytes).mediaBoxes).toEqual(['0 0 595.28 841.89']); // portrait
  const [w1, h1] = pdfImageSizes(turned.files[0].bytes)[0];
  expect(Math.abs(w1 - h0)).toBeLessThanOrEqual(2);
  expect(Math.abs(h1 - w0)).toBeLessThanOrEqual(2);

  for (let k = 0; k < 3; k++) await btn(page, 'Rotate page 1 clockwise').click(); // a full turn
  expect(await dims()).toEqual([tw, th]);
  const back = await createScan(page, `${info.project.name}-rotate-4`);
  const [w4, h4] = pdfImageSizes(back.files[0].bytes)[0];
  expect(Math.abs(w4 - w0)).toBeLessThanOrEqual(2);
  expect(Math.abs(h4 - h0)).toBeLessThanOrEqual(2);
});

test('Delete removes a page, and Undo brings deleted pages back in place, the latest first', async ({ page }, info) => {
  await page.goto('./');
  await addPhotos(page, ['page1', 'page2', 'card-front']);
  await expect(page.locator('#undoBar')).toBeHidden();

  await btn(page, 'Delete page 2').click();
  expect(await names(page)).toEqual(['page1.jpg', 'card-front.jpg']);
  await expect(page.locator('#undoBar')).toBeVisible();
  await expect(page.locator('#undoText')).toHaveText('Page 2 deleted.');
  await expect(page.locator('#undoBtn')).toBeFocused();
  await expect(status(page)).toHaveText('Page 2 deleted. Undo brings it back.');

  await btn(page, 'Delete page 1').click();
  expect(await names(page)).toEqual(['card-front.jpg']);
  await expect(page.locator('#undoText')).toHaveText('Page 1 deleted.');
  await btn(page, 'Delete page 1').click();
  expect(await names(page)).toEqual([]);
  await expect(page.locator('#go')).toBeDisabled();

  await page.keyboard.press('Enter'); // Undo has the focus
  expect(await names(page)).toEqual(['card-front.jpg']);
  await expect(page.locator('#go')).toBeEnabled();
  await expect(status(page)).toHaveText('Page 1 is back.');
  await expect(page.locator('#undoBtn')).toBeFocused(); // more to undo
  await page.click('#undoBtn');
  expect(await names(page)).toEqual(['page1.jpg', 'card-front.jpg']);
  await expect(page.locator('#undoText')).toHaveText('Page 2 deleted.');
  await page.click('#undoBtn');
  expect(await names(page)).toEqual(['page1.jpg', 'page2.jpg', 'card-front.jpg']);
  await expect(page.locator('#undoBar')).toBeHidden();
  expect(await focusedLabel(page)).toBe('Move page 2'); // the page that came back

  await setOptions(page, { preset: 'best', look: 'bw', fmt: 'pdf', fit: 'keep', orient: 'auto' });
  const res = await createScan(page, `${info.project.name}-undo`);
  expect(shapes(res.files[0].bytes)).toEqual(['port', 'port', 'land']);
});

test.describe('with the fake camera', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'uses the Chromium fake camera');
  test.use({ permissions: ['camera'] });

  const recordStreams = page => page.addInitScript(() => {
    window.__streams = [];
    // on the prototype, as in camera.spec.js: a stub on navigator.mediaDevices can be lost
    const gum = MediaDevices.prototype.getUserMedia;
    MediaDevices.prototype.getUserMedia = async function (c) { const s = await gum.call(this, c); window.__streams.push(s); return s; };
  });
  const liveTracks = page => page.evaluate(() => window.__streams.flatMap(s => s.getTracks()).filter(t => t.readyState === 'live').length);

  test('Retake opens the camera for that page and replaces its photo after one shot', async ({ page, context, baseURL }, info) => {
    const w = await watch(context, new URL(baseURL).origin);
    await recordStreams(page);
    await page.goto('./');
    await addPhotos(page, ['page1', 'page2']);

    // closing the viewfinder without a shot leaves the page as it was
    await btn(page, 'Retake page 1').click();
    await expect(page.locator('#camera')).toBeVisible();
    await expect(page.locator('#camCount')).toHaveText('Retaking page 1');
    await page.keyboard.press('Escape');
    await expect(page.locator('#camera')).toBeHidden();
    expect(await names(page)).toEqual(['page1.jpg', 'page2.jpg']);

    await btn(page, 'Retake page 2').click();
    await expect(page.locator('#camCount')).toHaveText('Retaking page 2');
    await expect(page.locator('#camShutter')).toBeEnabled();
    await page.click('#camShutter');
    await expect(page.locator('#camera')).toBeHidden(); // closes by itself after one shot
    await idle(page);
    expect(await liveTracks(page)).toBe(0);
    const after = await names(page);
    expect(after[0]).toBe('page1.jpg');
    expect(after[1]).toMatch(/^camera-page-1\.(png|jpg|webp)$/);
    await expect(status(page)).toHaveText('Page 2 retaken.');
    expect(await focusedLabel(page)).toBe('Retake page 2');
    // a camera shot: its automatic corners wait for a check
    await expect(page.locator('#pages .page').nth(1)).toHaveClass(/\bcheck\b/);
    await btn(page, 'Edges OK on page 2').click();
    await expect(page.locator('#pages .page.check')).toHaveCount(1); // page 1 was chosen, and is still to check

    await setOptions(page, { preset: 'best', look: 'grey', fmt: 'pdf' });
    const res = await createScan(page, `${info.project.name}-retake`);
    expect(pdfFacts(res.files[0].bytes).pages).toBe(2);
    expect(await w.cspViolations(page)).toEqual([]);
    expect(w.outsideOrigin()).toEqual([]);
  });

  test('camera shots: corners confirmed with one tap, all at once, or adjusted in the editor', async ({ page }) => {
    await page.goto('./');
    const shootPages = async n => {
      await page.click('#camBtn');
      await expect(page.locator('#camShutter')).toBeEnabled();
      for (let k = 1; k <= n; k++) {
        await page.click('#camShutter');
        await expect(page.locator('#camCount')).toHaveText(`${k} page${k > 1 ? 's' : ''} taken`);
        await expect(page.locator('#camShutter')).toBeEnabled();
      }
      await page.click('#camDone');
      await idle(page);
    };
    await shootPages(3);
    await expect(page.locator('#pages .page.check')).toHaveCount(3);
    await expect(page.locator('#checkBar')).toBeVisible();
    await expect(page.locator('#checkText')).toContainText('3 new pages');

    await btn(page, 'Edges OK on page 1').click(); // one tap
    await expect(page.locator('#pages .page.check')).toHaveCount(2);
    expect(await focusedLabel(page)).toBe('Adjust the corners of page 1');

    await btn(page, 'Adjust the edges of page 2').click(); // or the editor
    await expect(page.locator('#editor')).toHaveClass(/\bon\b/);
    await page.click('#edDone');
    await expect(page.locator('#editor')).not.toHaveClass(/\bon\b/);
    await expect(page.locator('#pages .page.check')).toHaveCount(1);
    await expect(page.locator('#checkBar')).toBeHidden(); // one left: its own button is enough

    await shootPages(2);
    await expect(page.locator('#pages .page.check')).toHaveCount(3);
    await page.click('#checkAll');
    await expect(page.locator('#pages .page.check')).toHaveCount(0);
    await expect(page.locator('#checkBar')).toBeHidden();
    await expect(status(page)).toHaveText('Edges confirmed on 3 pages.');
  });
});

test('Retake when the camera is blocked: the file input replaces that page', async ({ page, context, baseURL }) => {
  const w = await watch(context, new URL(baseURL).origin);
  await page.addInitScript(() => {
    MediaDevices.prototype.getUserMedia = () => Promise.reject(new DOMException('blocked', 'NotAllowedError'));
  });
  await page.goto('./');
  await addPhotos(page, ['page1', 'page2']);
  await btn(page, 'Retake page 2').click();
  await expect(page.locator('#camHelp')).toBeVisible();
  await expect(page.locator('#camFileBtn')).toHaveText('Take or choose a photo for page 2');

  await page.setInputFiles('#camFile', fx('card-front'));
  await expect.poll(() => names(page)).toEqual(['page1.jpg', 'card-front.jpg']);
  await idle(page);
  await expect(page.locator('#pages .page.check')).toHaveCount(2); // both pages wait for a check (retaken, and added first)
  await expect(page.locator('#camFileBtn')).toHaveText('Take or choose a photo');

  // afterwards the same input adds pages again
  await page.setInputFiles('#camFile', fx('card-back'));
  await expect.poll(() => names(page)).toEqual(['page1.jpg', 'card-front.jpg', 'card-back.jpg']);
  expect(await w.cspViolations(page)).toEqual([]);
});

test.describe('Retake on a phone opens the camera app', () => {
  test.beforeEach(async ({ page }) => { await asTouch(page); });

  test('the file input replaces that page, and the viewfinder stays closed', async ({ page, context, baseURL }, info) => {
    const w = await watch(context, new URL(baseURL).origin);
    await page.goto('./');
    await addPhotos(page, ['page1', 'page2']);
    await page.click('#checkAll');
    await expect(page.locator('#pages .page.check')).toHaveCount(0);

    // opened by the tap itself (a user gesture), one photo, no viewfinder
    const chooser = page.waitForEvent('filechooser');
    await btn(page, 'Retake page 2').click();
    const c = await chooser;
    expect(c.isMultiple()).toBe(false);
    await expect(page.locator('#camera')).toBeHidden();
    await c.setFiles(fx('card-front'));
    await expect.poll(() => names(page)).toEqual(['page1.jpg', 'card-front.jpg']);
    await idle(page);
    await expect(status(page)).toHaveText('Page 2 retaken.');
    expect(await focusedLabel(page)).toBe('Retake page 2');
    // the retaken page waits for its check; the other keeps its confirmation
    await expect(page.locator('#pages .page').nth(1)).toHaveClass(/\bcheck\b/);
    await expect(page.locator('#pages .page').nth(0)).not.toHaveClass(/\bcheck\b/);
    await expect(page.locator('#camFileBtn')).toHaveText('Take or choose a photo');

    await setOptions(page, { preset: 'best', look: 'grey', fmt: 'pdf' });
    const res = await createScan(page, `${info.project.name}-retake-native`);
    expect(pdfFacts(res.files[0].bytes).pages).toBe(2);
    expect(await w.cspViolations(page)).toEqual([]);
    expect(w.outsideOrigin()).toEqual([]);
  });

  test('a cancelled retake changes nothing, and the next Take next page adds a page', async ({ page }) => {
    await page.goto('./');
    await addPhotos(page, ['page1', 'page2']);
    const chooser = page.waitForEvent('filechooser');
    await btn(page, 'Retake page 1').click();
    await chooser; // the camera app is closed without a photo: no change event
    expect(await names(page)).toEqual(['page1.jpg', 'page2.jpg']);

    const next = page.waitForEvent('filechooser');
    await page.click('#nextBtn');
    await (await next).setFiles(fx('card-back'));
    await expect.poll(() => names(page)).toEqual(['page1.jpg', 'page2.jpg', 'card-back.jpg']);
  });
});
