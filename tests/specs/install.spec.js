// Installability: Chromium reports no installability errors (CDP), the manifest has what the
// install prompts and home screens use, and the iOS home-screen tags are in place.
const { test, expect, chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { serveCopy } = require('../helpers/server');

const ROOT = path.join(__dirname, '..', '..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
/** [width, height] of a PNG, from its IHDR chunk. */
const pngSize = f => { const b = fs.readFileSync(path.join(ROOT, f)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

/**
 * Chromium's own view of the page at url: {manifest, errors} from CDP. Chromium's headless
 * shell (Playwright's default) has no install support and reports no errors at all, and
 * Playwright's usual contexts are incognito, where nothing installs. So this launches the
 * full browser, in its new headless mode, with a throwaway profile.
 */
async function chromiumInstallCheck(url, profile) {
  const ctx = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true });
  try {
    const page = ctx.pages()[0] || await ctx.newPage();
    await page.goto(url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    const cdp = await ctx.newCDPSession(page);
    return {
      manifest: await cdp.send('Page.getAppManifest'),
      errors: (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map(e => e.errorId),
    };
  } finally {
    await ctx.close();
  }
}

test('Chromium: no installability errors (CDP Page.getInstallabilityErrors)', async ({ browserName, baseURL }, info) => {
  test.skip(browserName !== 'chromium', 'CDP is Chromium only');
  const { manifest, errors } = await chromiumInstallCheck(baseURL, info.outputPath('profile'));
  expect(manifest.url).toMatch(/\/manifest\.webmanifest$/);
  expect(manifest.errors).toEqual([]);
  expect(errors).toEqual([]);
});

test('Chromium: the installability check does catch a broken manifest', async ({ browserName }, info) => {
  test.skip(browserName !== 'chromium', 'CDP is Chromium only');
  const dir = info.outputPath('site');
  const site = await serveCopy(dir);
  try {
    const { icons, ...noIcons } = MANIFEST;
    fs.writeFileSync(path.join(dir, 'manifest.webmanifest'), JSON.stringify(noIcons));
    const { errors } = await chromiumInstallCheck(site.url, info.outputPath('profile'));
    expect(errors).toContain('manifest-missing-suitable-icon');
  } finally {
    await site.close();
  }
});

test('the manifest: id, name, standalone, theme, icons (any and maskable) and shortcuts', async ({ browserName }) => {
  test.skip(browserName !== 'chromium', 'checks files only: once is enough');
  const m = MANIFEST;
  expect(m).toMatchObject({ id: './', name: 'Scan to A4', short_name: 'Scan to A4', start_url: './', scope: './', display: 'standalone' });
  expect(m.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
  expect(m.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  const purposes = icon => (icon.purpose || 'any').split(/\s+/);
  for (const icon of [...m.icons, ...m.shortcuts.flatMap(s => s.icons)]) {
    expect(icon.type).toBe('image/png');
    expect(pngSize(icon.src).join('x'), icon.src).toBe(icon.sizes);
  }
  const any = m.icons.filter(i => purposes(i).includes('any')).map(i => i.sizes);
  expect(any).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(m.icons.filter(i => purposes(i).includes('maskable')).map(i => i.sizes)).toContain('512x512');
  expect(m.shortcuts.map(s => [s.name, s.url])).toEqual([['Scan ID card', './?fit=card'], ['Aadhaar update', './?preset=aadhaar']]);
});

test('iOS home screen: apple-touch-icon, apple-mobile-web-app-title and theme colour', async ({ page }) => {
  await page.goto('./');
  const head = await page.evaluate(() => ({
    icon: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href'),
    title: document.querySelector('meta[name="apple-mobile-web-app-title"]')?.content,
    theme: document.querySelector('meta[name="theme-color"]')?.content,
    manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('href'),
  }));
  expect(head).toEqual({ icon: 'icons/apple-touch-icon.png', title: MANIFEST.short_name, theme: MANIFEST.theme_color, manifest: 'manifest.webmanifest' });
  expect(pngSize(head.icon)).toEqual([180, 180]);
  const res = await page.request.get(head.icon);
  expect(res.headers()['content-type']).toBe('image/png');
});

test('the shortcuts open the app with their settings, offline too', async ({ page, context }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.goto('./?fit=card');
  await expect(page.locator('input[name=fit][value=card]')).toBeChecked();
  await page.goto('./?preset=aadhaar');
  await expect(page.locator('#preset')).toHaveValue('aadhaar');
});
