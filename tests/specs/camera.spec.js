// Camera access works under the strict CSP. Chromium's fake camera only: WebKit has none.
const { test, expect } = require('@playwright/test');
const { watch } = require('../helpers/app');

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
