// Keyboard only (M4): the whole flow, from adding photos to downloading the scan, with Tab,
// Shift+Tab, Enter, Space, the arrow keys and Escape. The only other input is the file chooser
// itself, which the operating system would show: Playwright answers it.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { fx, watch, asTouch, idle, pdfFacts, OUT } = require('../helpers/app');

const focused = page => page.evaluate(() => {
  const a = document.activeElement;
  return a ? (a.getAttribute('aria-label') || a.id || a.textContent.trim()) : null;
});
/** Presses Tab (or Shift+Tab) until the focus is on an element matching sel. */
async function tabTo(page, sel, { back = false, max = 80 } = {}) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab');
    if (await page.evaluate(s => !!document.activeElement && document.activeElement.matches(s), sel)) return;
  }
  throw new Error(`Tab never reached ${sel}; the focus is on ${await focused(page)}`);
}
const names = page => page.locator('#pages .page canvas').evaluateAll(cs => cs.map(c => c.getAttribute('aria-label').split(', ')[1]));
/** Collects the file choosers the page opens. Listening from the start, before any key is
 *  pressed, makes sure Playwright intercepts the very first one. */
function choosers(page) {
  const seen = [];
  page.on('filechooser', c => seen.push(c));
  return async () => { await expect.poll(() => seen.length).toBeGreaterThan(0); return seen.shift(); };
}
const handlePos = (page, k) => page.locator('#edWrap .handle').nth(k).evaluate(h => [parseFloat(h.style.left), parseFloat(h.style.top)]);

test('keyboard only: add photos, reorder, adjust corners, choose options, create and download', async ({ page, context, baseURL }, info) => {
  const w = await watch(context, new URL(baseURL).origin);
  const nextChooser = choosers(page);
  await page.goto('./');
  await page.waitForFunction(() => document.getElementById('preset').options.length > 0);

  // 1. Choose photos is a real button: Enter opens the file chooser
  await tabTo(page, '#fileBtn');
  await page.keyboard.press('Enter');
  const chooser = await nextChooser();
  expect(chooser.isMultiple()).toBe(true);
  await chooser.setFiles([fx('page1'), fx('page2')]);
  await expect(page.locator('#pages .page')).toHaveCount(2);
  await idle(page);
  expect(await focused(page)).toBe('fileBtn'); // back where it was after the busy screen

  // 2. reorder: the arrow keys on page 2's grip make it page 1
  await tabTo(page, '#pages .page:nth-child(2) [data-act=grip]');
  await page.keyboard.press('ArrowLeft');
  expect(await names(page)).toEqual(['page2.jpg', 'page1.jpg']);
  expect(await focused(page)).toBe('Move page 1');

  // 3. corner editor: Space opens it, the focus is on the first corner, arrows nudge it
  //    (Shift: 10 px), Tab goes to the next corner, Escape cancels and gives the focus back
  await tabTo(page, '#pages .page:nth-child(1) [data-act=corners]');
  await page.keyboard.press('Space');
  await expect(page.locator('#editor')).toHaveClass(/\bon\b/);
  await expect(page.getByRole('dialog', { name: 'Corners of page 1' })).toBeVisible();
  await expect(page.locator('#edWrap .handle')).toHaveCount(4);
  expect(await focused(page)).toBe('Top-left corner');
  const tl = await handlePos(page, 0);
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ArrowDown');
  const tl2 = await handlePos(page, 0);
  expect(tl2[0] - tl[0]).toBeCloseTo(20, 0);
  expect(tl2[1] - tl[1]).toBeCloseTo(1, 0);
  await page.keyboard.press('Tab');
  expect(await focused(page)).toBe('Top-right corner');
  await expect(page.locator('main')).toHaveAttribute('inert', ''); // the page behind is out of reach
  await page.keyboard.press('Escape');
  await expect(page.locator('#editor')).not.toHaveClass(/\bon\b/);
  expect(await focused(page)).toBe('Adjust the corners of page 1');

  //    again with Enter; move the top-right corner, Tab round the dialog, and Done
  await page.keyboard.press('Enter');
  await expect(page.locator('#editor')).toHaveClass(/\bon\b/);
  expect(await focused(page)).toBe('Top-left corner');
  await page.keyboard.press('Tab');
  const tr = await handlePos(page, 1);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowDown');
  const tr2 = await handlePos(page, 1);
  expect(tr2[0] - tr[0]).toBeCloseTo(-10, 0);
  expect(tr2[1] - tr[1]).toBeCloseTo(10, 0);
  await tabTo(page, '#edDone', { max: 10 });
  await page.keyboard.press('Tab'); // round to the first corner
  expect(await focused(page)).toBe('Top-left corner');
  await page.keyboard.press('Shift+Tab'); // and back
  expect(await focused(page)).toBe('edDone');
  await page.keyboard.press('Enter');
  await expect(page.locator('#editor')).not.toHaveClass(/\bon\b/);
  expect(await focused(page)).toBe('Adjust the corners of page 1');
  await expect(page.locator('#pagesLive')).toHaveText('Corners of page 1 saved.');

  // 4. options: the radios take the arrow keys
  await tabTo(page, 'input[name=look]');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('input[name=look][value=grey]')).toBeChecked();
  await expect(page.locator('input[name=look][value=grey]')).toBeFocused();
  await tabTo(page, 'input[name=fit]');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('input[name=fit][value=keep]')).toBeChecked();

  // 5. Create scan; the result's heading takes the focus
  await tabTo(page, '#go');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.getElementById('result').hidden && document.querySelector('#resFiles a') && !document.getElementById('busy').classList.contains('on'), null, { timeout: 120_000 });
  expect(await focused(page)).toBe('resTitle');
  await expect(page.locator('#resInfo .stat')).toContainText('fits');

  // 6. name the file and download it
  await page.keyboard.press('Tab');
  expect(await focused(page)).toBe('fileName');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('keyboard-only');
  await tabTo(page, '#resFiles a[download]', { max: 5 });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect(dl.suggestedFilename()).toBe('keyboard-only.pdf');
  fs.mkdirSync(OUT, { recursive: true });
  const dest = path.join(OUT, `${info.project.name}-keyboard-only.pdf`);
  await dl.saveAs(dest);
  expect(pdfFacts(fs.readFileSync(dest)).pages).toBe(2);

  expect(await w.cspViolations(page)).toEqual([]);
  expect(w.outsideOrigin()).toEqual([]);
});

test('keyboard: Cancel takes the focus while scanning, and the focus comes back after', async ({ page }) => {
  await page.goto('./');
  await page.setInputFiles('#file', ['page1', 'page2', 'page1', 'page2'].map(fx));
  await expect(page.locator('#pages .page')).toHaveCount(4);
  await idle(page);
  await page.selectOption('#preset', 'best');
  await page.locator('input[name=look][value=colour]').check();
  await page.locator('#go').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#cancel')).toBeFocused();
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  await page.keyboard.press('Enter'); // Cancel
  await expect(page.locator('#busy')).not.toHaveClass(/\bon\b/);
  await expect(page.locator('#go')).toBeFocused();
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
  await expect(page.locator('#busyText')).toHaveText('');
});

test('the camera help button takes the focus and is described by the explanation', async ({ page }) => {
  await page.addInitScript(() => {
    MediaDevices.prototype.getUserMedia = () => Promise.reject(new DOMException('no camera here', 'NotAllowedError'));
  });
  const nextChooser = choosers(page);
  await page.goto('./');
  await page.locator('#camBtn').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#camFileBtn')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Take or choose a photo' })).toHaveAccessibleDescription(/Camera access is blocked/);
  await page.keyboard.press('Enter');
  await (await nextChooser()).setFiles(fx('page1'));
  await expect(page.locator('#pages .page')).toHaveCount(1);
});

test('keyboard on a phone layout: Take photo, then Take next page at the top and under the list', async ({ page, context, baseURL }) => {
  const w = await watch(context, new URL(baseURL).origin);
  await asTouch(page);
  const nextChooser = choosers(page);
  await page.goto('./');
  await page.waitForFunction(() => document.getElementById('preset').options.length > 0);

  // Take photo is the first control of the section; Enter opens the camera app's chooser
  await tabTo(page, '#camAppBtn');
  expect(await focused(page)).toBe('camAppBtn');
  await page.keyboard.press('Enter');
  const first = await nextChooser();
  expect(first.isMultiple()).toBe(false);
  await first.setFiles(fx('page1'));
  await expect(page.locator('#pages .page')).toHaveCount(1);
  await idle(page);
  expect(await focused(page)).toBe('camAppBtn'); // the same button, now "Take next page"
  await expect(page.locator('#camAppBtn')).toHaveText('Take next page');
  await page.keyboard.press('Space');
  await (await nextChooser()).setFiles(fx('page2'));
  await expect(page.locator('#pages .page')).toHaveCount(2);
  await idle(page);
  await expect(page.locator('#pagesLive')).toHaveText('Page 2 added. Take next page adds another.');

  // the button under the list is reached by Tab after the page controls, and Enter works there too
  await tabTo(page, '#nextBtn');
  expect(await focused(page)).toBe('nextBtn');
  await expect(page.locator('#nextBtn')).toHaveAccessibleName('Take next page');
  await page.keyboard.press('Enter');
  await (await nextChooser()).setFiles(fx('card-front'));
  await expect(page.locator('#pages .page')).toHaveCount(3);
  await idle(page);
  expect(await focused(page)).toBe('nextBtn');
  // the live camera is the last of the add controls, a plain button too
  await tabTo(page, '#camBtn', { back: true });
  expect(await focused(page)).toBe('camBtn');
  expect(await w.cspViolations(page)).toEqual([]);
});
