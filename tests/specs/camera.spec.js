// Camera capture (M5). The viewfinder tests use Chromium's fake camera (WebKit has none);
// the permission-denied tests stub getUserMedia and run everywhere.
const { test, expect } = require('@playwright/test');
const { fx, watch, asTouch, idle, setOptions, createScan, pdfFacts } = require('../helpers/app');

// The stubs below patch MediaDevices.prototype, not navigator.mediaDevices itself. In WebKit
// a stub set on navigator.mediaDevices was sometimes not the one the app called: the app
// reached the real getUserMedia (denied in CI) while the stub counted no calls. The likely
// cause is a new wrapper object for navigator.mediaDevices, which loses own properties.

/** Records every stream the app opens, and the constraints it asked for. */
const recordStreams = page => page.addInitScript(() => {
  window.__streams = []; window.__constraints = [];
  const gum = MediaDevices.prototype.getUserMedia;
  MediaDevices.prototype.getUserMedia = async function (c) { window.__constraints.push(c); const s = await gum.call(this, c); window.__streams.push(s); return s; };
});
const liveTracks = page => page.evaluate(() => window.__streams.flatMap(s => s.getTracks()).filter(t => t.readyState === 'live').length);
const setHidden = (page, hidden) => page.evaluate(h => {
  if (h) Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  else delete document.visibilityState;
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);

async function openViewfinder(page) {
  await page.click('#camBtn');
  await expect(page.locator('#camera')).toBeVisible();
  await expect(page.locator('#camShutter')).toBeEnabled();
}
async function shoot(page, n) {
  await page.click('#camShutter');
  await expect(page.locator('#camCount')).toHaveText(`${n} page${n > 1 ? 's' : ''} taken`);
  await expect(page.locator('#camShutter')).toBeEnabled();
}

test.describe('with the fake camera', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'uses the Chromium fake camera');
  test.use({ permissions: ['camera'] });

  test('getUserMedia (rear camera, 4K ideal) works under the CSP, and tracks stop', async ({ page, context, baseURL }) => {
    const w = await watch(context, new URL(baseURL).origin);
    await page.goto('./');
    const r = await page.evaluate(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false });
      const track = stream.getVideoTracks()[0];
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.srcObject = stream;
      await v.play();
      await new Promise(res => setTimeout(res, 300));
      const out = { w: v.videoWidth, h: v.videoHeight, torch: 'torch' in (track.getCapabilities?.() || {}), imageCapture: 'ImageCapture' in window };
      track.stop();
      out.state = track.readyState;
      return out;
    });
    expect(r.w).toBeGreaterThan(0);
    expect(r.h).toBeGreaterThan(0);
    expect(r.state).toBe('ended');
    expect(await w.cspViolations(page)).toEqual([]);
  });

  test('captures 3 pages into a scan, and the tracks stop when the viewfinder closes', async ({ page, context, baseURL }, info) => {
    const w = await watch(context, new URL(baseURL).origin);
    await recordStreams(page);
    await page.goto('./');
    await openViewfinder(page);
    expect(await page.evaluate(() => window.__constraints[0])).toEqual({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 } }, audio: false });
    await expect(page.locator('#camCount')).toHaveText('No pages yet');
    await expect(page.locator('#camTorch')).toBeHidden(); // the fake camera has no torch
    await expect(page.locator('#camShutter')).toBeFocused();
    // the live outline runs: its canvas is sized to the viewfinder
    await page.waitForFunction(() => document.getElementById('camOutline').width > 0);
    expect(await liveTracks(page)).toBe(1);

    for (let n = 1; n <= 3; n++) await shoot(page, n);
    await page.click('#camDone');
    await expect(page.locator('#camera')).toBeHidden();
    expect(await liveTracks(page)).toBe(0);
    expect(await page.evaluate(() => document.getElementById('camVideo').srcObject)).toBeNull();
    await expect(page.locator('#camBtn')).toBeFocused();

    await expect(page.locator('#pages .page')).toHaveCount(3);
    await idle(page);
    await setOptions(page, { preset: 'best', look: 'grey', fmt: 'pdf' });
    const res = await createScan(page, `${info.project.name}-camera`);
    expect(res.fits, res.info).toBe(true);
    expect(pdfFacts(res.files[0].bytes).pages).toBe(3);
    expect(await w.cspViolations(page)).toEqual([]);
    expect(w.outsideOrigin()).toEqual([]);
  });

  test('on a phone the viewfinder is the secondary "Live camera" button, and still takes pages', async ({ page, context, baseURL }) => {
    const w = await watch(context, new URL(baseURL).origin);
    await asTouch(page);
    await recordStreams(page);
    await page.goto('./');
    await expect(page.locator('#camBtn')).toHaveText('Live camera (lower quality)');
    await openViewfinder(page);
    await shoot(page, 1);
    await shoot(page, 2);
    await page.click('#camDone');
    await expect(page.locator('#camera')).toBeHidden();
    expect(await liveTracks(page)).toBe(0);
    await expect(page.locator('#camBtn')).toBeFocused();
    await expect(page.locator('#pages .page')).toHaveCount(2);
    await idle(page);
    await expect(page.locator('#camAppBtn')).toHaveText('Take next page');
    await expect(page.locator('#pages .page.check')).toHaveCount(2); // the one-tap check, as for every page
    expect(await w.cspViolations(page)).toEqual([]);
    expect(w.outsideOrigin()).toEqual([]);
  });

  test('Escape closes the viewfinder, and a hidden page has no camera until it is shown again', async ({ page, context, baseURL }) => {
    const w = await watch(context, new URL(baseURL).origin);
    await recordStreams(page);
    await page.goto('./');
    await openViewfinder(page);
    expect(await liveTracks(page)).toBe(1);

    await setHidden(page, true);
    expect(await liveTracks(page)).toBe(0);
    await expect(page.locator('#camShutter')).toBeDisabled();
    await expect(page.locator('#camMsg')).toHaveText('Camera paused.');

    await setHidden(page, false);
    await expect(page.locator('#camShutter')).toBeEnabled();
    expect(await liveTracks(page)).toBe(1);
    await shoot(page, 1);

    await page.keyboard.press('Escape');
    await expect(page.locator('#camera')).toBeHidden();
    expect(await liveTracks(page)).toBe(0);
    await expect(page.locator('#pages .page')).toHaveCount(1); // what was taken is kept
    expect(await w.cspViolations(page)).toEqual([]);
  });

  // a stubbed still camera: reports a 4000 x 3000 maximum, and a takePhoto() that records what it was asked for
  const stubStill = (page, { refuseSize = false } = {}) => page.addInitScript(refuse => {
    window.__asked = [];
    ImageCapture.prototype.getPhotoCapabilities = async () => ({ imageWidth: { min: 80, max: 4000, step: 1 }, imageHeight: { min: 60, max: 3000, step: 1 } });
    ImageCapture.prototype.takePhoto = async function (settings) {
      window.__asked.push(settings || null);
      if (settings && refuse) throw new DOMException('size not supported', 'UnknownError');
      const c = new OffscreenCanvas(640, 480); c.getContext('2d').fillRect(0, 0, 640, 480);
      return c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    };
  }, refuseSize);

  test('takePhoto() asks for the largest still the camera reports', async ({ page }) => {
    await stubStill(page);
    await page.goto('./');
    await openViewfinder(page);
    await shoot(page, 1);
    await shoot(page, 2);
    expect(await page.evaluate(() => window.__asked)).toEqual([{ imageWidth: 4000, imageHeight: 3000 }, { imageWidth: 4000, imageHeight: 3000 }]);
    await expect(page.locator('#camMsg')).toContainText('Photo 2: 640 × 480 px');
  });

  test('a camera that refuses that size still takes a photo with plain takePhoto(), not a video frame', async ({ page }) => {
    await stubStill(page, { refuseSize: true });
    await page.goto('./');
    await openViewfinder(page);
    await shoot(page, 1);
    await shoot(page, 2);
    expect(await page.evaluate(() => window.__asked)).toEqual([{ imageWidth: 4000, imageHeight: 3000 }, null, null]);
  });

  test('falls back to a full video frame when takePhoto fails', async ({ page }) => {
    await page.addInitScript(() => {
      window.__takePhoto = 0;
      ImageCapture.prototype.takePhoto = function () { window.__takePhoto++; return Promise.reject(new DOMException('no photo', 'UnknownError')); };
      window.__shots = [];
      const F = window.File;
      window.File = class extends F { constructor(bits, name, o) { super(bits, name, o); if (/^camera-/.test(name)) window.__shots.push({ name, type: this.type, size: this.size }); } };
    });
    await page.goto('./');
    await openViewfinder(page);
    await shoot(page, 1);
    await shoot(page, 2);
    // the first shot tries the largest size and then plain takePhoto(); neither is tried again
    expect(await page.evaluate(() => window.__takePhoto)).toBeLessThanOrEqual(2);
    expect(await page.evaluate(() => window.__takePhoto)).toBeGreaterThanOrEqual(1);
    const shots = await page.evaluate(() => window.__shots);
    expect(shots.map(s => s.type)).toEqual(['image/jpeg', 'image/jpeg']);
    expect(shots.every(s => s.size > 10_000)).toBe(true);
    await page.click('#camDone');
    await expect(page.locator('#pages .page')).toHaveCount(2);
  });

  test('without ImageCapture, a video frame is used', async ({ page }) => {
    await page.addInitScript(() => { delete window.ImageCapture; });
    await page.goto('./');
    await openViewfinder(page);
    await shoot(page, 1);
    await page.click('#camDone');
    await expect(page.locator('#pages .page')).toHaveCount(1);
  });

  test('the torch button appears only when the camera has a torch, and switches it', async ({ page }) => {
    await page.addInitScript(() => {
      window.__applied = [];
      const caps = MediaStreamTrack.prototype.getCapabilities;
      MediaStreamTrack.prototype.getCapabilities = function () { return { ...caps.call(this), torch: true }; };
      MediaStreamTrack.prototype.applyConstraints = function (c) { window.__applied.push(c); return Promise.resolve(); };
    });
    await page.goto('./');
    await openViewfinder(page);
    const torch = page.locator('#camTorch');
    await expect(torch).toBeVisible();
    await expect(torch).toHaveAttribute('aria-pressed', 'false');
    await torch.click();
    await expect(torch).toHaveAttribute('aria-pressed', 'true');
    await torch.click();
    await expect(torch).toHaveAttribute('aria-pressed', 'false');
    // the fake camera offers continuous focus, which the viewfinder asks for when it starts
    expect(await page.evaluate(() => window.__applied)).toEqual([
      { advanced: [{ focusMode: 'continuous' }] }, { advanced: [{ torch: true }] }, { advanced: [{ torch: false }] },
    ]);
  });
});

test('Take photo (a phone) opens the camera app through the file input and adds the photo', async ({ page, context, baseURL }) => {
  const w = await watch(context, new URL(baseURL).origin);
  await asTouch(page); // the button is shown on a phone or tablet only (native-camera.spec.js has the rest)
  await page.goto('./');
  await expect(page.locator('#camFile')).toHaveAttribute('capture', 'environment');
  const chooser = page.waitForEvent('filechooser');
  await page.click('#camAppBtn');
  await (await chooser).setFiles(fx('page1'));
  await expect(page.locator('#pages .page')).toHaveCount(1);
  expect(await w.cspViolations(page)).toEqual([]);
  expect(w.outsideOrigin()).toEqual([]);
});

// A synthetic camera: a canvas stream of a white sheet on a dark desk. Runs on every engine.
test('the live outline finds the sheet in the frame', async ({ page, context, baseURL }) => {
  const w = await watch(context, new URL(baseURL).origin);
  await page.addInitScript(() => {
    window.__fakeCam = { installed: false, calls: 0, error: null };
    MediaDevices.prototype.getUserMedia = async () => {
      window.__fakeCam.calls++;
      const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
      const x = c.getContext('2d');
      const draw = () => {
        x.fillStyle = '#2a2a2a'; x.fillRect(0, 0, 1280, 720);
        x.fillStyle = '#f4f4f0'; x.beginPath();
        [[420, 90], [880, 130], [850, 640], [390, 610]].forEach(([a, b], k) => k ? x.lineTo(a, b) : x.moveTo(a, b));
        x.closePath(); x.fill();
      };
      draw(); setInterval(draw, 100);
      try { return c.captureStream(10); } catch (e) { window.__fakeCam.error = String(e); throw e; }
    };
    window.__fakeCam.installed = true;
  });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto('./');
  const state = () => page.evaluate(() => ({ fakeCam: window.__fakeCam, msg: document.getElementById('camMsg').textContent, help: document.getElementById('camHelp').hidden ? null : document.getElementById('camHelpText').textContent, gum: typeof navigator.mediaDevices?.getUserMedia }));
  await page.click('#camBtn');
  // The viewfinder opens at once; it closes again, showing #camHelp, only if the camera can't
  // start. Wait for either, so a failure says why instead of timing out on "hidden".
  await page.waitForFunction(() => !document.getElementById('camera').hidden || !document.getElementById('camHelp').hidden, null, { timeout: 30_000 })
    .catch(async e => { throw new Error(`${e.message}\nstate: ${JSON.stringify(await state())}\nerrors: ${JSON.stringify(errors)}`); });
  if (await page.locator('#camera').isHidden()) throw new Error(`the viewfinder closed: ${JSON.stringify(await state())}\nerrors: ${JSON.stringify(errors)}`);
  await expect(page.locator('#camShutter'), JSON.stringify({ errors })).toBeEnabled({ timeout: 15_000 }).catch(async e => {
    throw new Error(`${e.message}\nstate: ${JSON.stringify(await state())}\nerrors: ${JSON.stringify(errors)}`);
  });
  // the outline is filled with translucent blue: inside the sheet it is painted, outside not
  const painted = () => page.evaluate(() => {
    const c = document.getElementById('camOutline'), v = document.getElementById('camVideo');
    if (!c.width || !v.videoWidth) return null;
    const s = Math.min(c.width / v.videoWidth, c.height / v.videoHeight);
    const ox = (c.width - v.videoWidth * s) / 2, oy = (c.height - v.videoHeight * s) / 2;
    const at = (fx, fy) => c.getContext('2d').getImageData(Math.round(ox + fx * v.videoWidth * s), Math.round(oy + fy * v.videoHeight * s), 1, 1).data[3];
    return { inside: at(0.5, 0.5), outside: at(0.1, 0.1) };
  });
  await expect.poll(async () => (await painted())?.inside).toBeGreaterThan(0);
  expect((await painted()).outside).toBe(0);
  await page.click('#camDone');
  await expect(page.locator('#camera')).toBeHidden();
  expect(await w.cspViolations(page)).toEqual([]);
});

test.describe('when the camera cannot start', () => {
  const denyWith = (page, name) => page.addInitScript(n => {
    MediaDevices.prototype.getUserMedia = () => Promise.reject(new DOMException('no camera here', n));
  }, name);

  test('permission denied: explains it and offers the camera app through the file input', async ({ page, context, baseURL }) => {
    const w = await watch(context, new URL(baseURL).origin);
    await denyWith(page, 'NotAllowedError');
    await page.goto('./');
    await page.click('#camBtn');
    await expect(page.locator('#camHelp')).toBeVisible();
    await expect(page.locator('#camHelpText')).toContainText('Camera access is blocked');
    await expect(page.locator('#camera')).toBeHidden();
    const input = page.locator('#camFile');
    await expect(input).toHaveAttribute('accept', 'image/*');
    await expect(input).toHaveAttribute('capture', 'environment');
    await input.setInputFiles(fx('page1'));
    await expect(page.locator('#pages .page')).toHaveCount(1);
    expect(await w.cspViolations(page)).toEqual([]);
  });

  test('no camera: says so', async ({ page }) => {
    await denyWith(page, 'NotFoundError');
    await page.goto('./');
    await page.click('#camBtn');
    await expect(page.locator('#camHelpText')).toContainText('No camera was found');
    await expect(page.locator('#camera')).toBeHidden();
  });
});
