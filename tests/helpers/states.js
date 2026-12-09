// The app's main states, for the accessibility checks (axe and target sizes). Each one loads
// the page and drives it with the mouse into that state; the caller has set the viewport and
// the colour scheme first.
const { expect } = require('@playwright/test');
const { fx, idle, addPhotos, setOptions, createScan, asTouch, confidenceSequence } = require('./app');

/** Makes the page look like Safari on an iPhone (a browser tab, not the home-screen app). */
const asIPhone = page => page.addInitScript(() => {
  Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get: () => false });
  Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => 5 });
});
const started = page => page.waitForFunction(() => document.getElementById('preset').options.length > 0);
const btn = (page, name) => page.getByRole('button', { name, exact: true });

/** name -> { chromiumOnly, async setup(page, info) } */
const STATES = {
  empty: {
    async setup(page) { await page.goto('./'); await started(page); },
  },
  // three pages (one deleted, so the Undo bar shows), a skipped HEIC photo's message and the
  // custom size fields
  pages: {
    async setup(page) {
      await page.goto('./');
      await addPhotos(page, ['page1', 'page2', 'card-front']);
      await page.setInputFiles('#file', [{ name: 'photo.heic', mimeType: 'image/heic', buffer: Buffer.from('fake') }]);
      await expect(page.locator('#msg')).toContainText('HEIC');
      await idle(page);
      await btn(page, 'Delete page 3').click();
      await expect(page.locator('#undoBar')).toBeVisible();
      await setOptions(page, { preset: 'custom' });
      await expect(page.locator('#customBox')).toBeVisible();
    },
  },
  result: {
    async setup(page, info) {
      await page.goto('./');
      await addPhotos(page, ['page1']);
      await setOptions(page, { preset: 'aadhaar' });
      await createScan(page, `${info.project.name}-a11y-result`);
      await expect(page.locator('#resPreview img')).toHaveCount(1);
    },
  },
  editor: {
    async setup(page) {
      await page.goto('./');
      await addPhotos(page, ['page1']);
      await btn(page, 'Adjust the corners of page 1').click();
      await expect(page.locator('#editor')).toHaveClass(/\bon\b/);
      await expect(page.locator('#edWrap .handle')).toHaveCount(4);
    },
  },
  // the camera could not start: the explanation and the camera-app button
  cameraHelp: {
    async setup(page) {
      await page.addInitScript(() => {
        MediaDevices.prototype.getUserMedia = () => Promise.reject(new DOMException('no camera here', 'NotAllowedError'));
      });
      await page.goto('./');
      await page.click('#camBtn');
      await expect(page.locator('#camHelp')).toBeVisible();
    },
  },
  // a phone or tablet (coarse pointer): Take photo first, the live camera a small extra
  touch: {
    async setup(page) { await asTouch(page); await page.goto('./'); await started(page); },
  },
  // a phone with three added pages: Take next page twice, the corner check on every page, and
  // one page the edge detection is not sure about
  touchPages: {
    async setup(page) {
      await asTouch(page);
      await confidenceSequence(page, [false, undefined, true]);
      await page.goto('./');
      await addPhotos(page, ['page1', 'page2', 'card-front']);
      await expect(page.locator('#camAppBtn')).toHaveText('Take next page');
      await expect(page.locator('#nextBtn')).toBeVisible();
      await expect(page.locator('#checkBar')).toBeVisible();
      await expect(page.locator('.unsureNote')).toHaveCount(1);
    },
  },
  // a desktop with added pages: the webcam stays the main button, no camera app button
  desktopPages: {
    async setup(page) {
      await page.goto('./');
      await addPhotos(page, ['page1', 'page2']);
      await expect(page.locator('#camAppBtn')).toBeHidden();
      await expect(page.locator('#nextRow')).toBeHidden();
    },
  },
  iosHint: {
    async setup(page) {
      await asIPhone(page);
      await page.goto('./');
      await expect(page.locator('#iosHint')).toBeVisible();
    },
  },
  // Chromium's fake camera: the viewfinder after one shot
  camera: {
    chromiumOnly: true,
    async setup(page) {
      await page.goto('./');
      await page.click('#camBtn');
      await expect(page.locator('#camShutter')).toBeEnabled();
      await page.click('#camShutter');
      await expect(page.locator('#camCount')).toHaveText('1 page taken');
      await expect(page.locator('#camShutter')).toBeEnabled();
    },
  },
  // two camera shots waiting for their corners to be checked (Edges OK, Adjust, All edges OK)
  check: {
    chromiumOnly: true,
    async setup(page) {
      await page.goto('./');
      await page.click('#camBtn');
      await expect(page.locator('#camShutter')).toBeEnabled();
      for (const n of ['1 page taken', '2 pages taken']) {
        await page.click('#camShutter');
        await expect(page.locator('#camCount')).toHaveText(n);
        await expect(page.locator('#camShutter')).toBeEnabled();
      }
      await page.click('#camDone');
      await idle(page);
      await expect(page.locator('#checkBar')).toBeVisible();
    },
  },
};

module.exports = { STATES, fx };
