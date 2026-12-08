// The one-time "Share, then Add to Home Screen" hint for iPhone and iPad. The test browsers
// are desktop ones, so the iOS signals (navigator.standalone, touch points) are stubbed.
const { test, expect } = require('@playwright/test');
const { watch } = require('../helpers/app');

const KEY = 'scan-a4-ios-hint-dismissed';

/** Makes the page look like Safari on an iPhone, as a browser tab or as the home-screen app. */
const asIPhone = (page, standalone) => page.addInitScript(s => {
  Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get: () => s });
  Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => 5 });
}, standalone);

const hint = page => page.getByRole('complementary', { name: 'Install it on this iPhone or iPad' });

test('iPhone Safari, not installed: the hint shows until dismissed, then never again', async ({ page, context, baseURL }) => {
  const w = await watch(context, new URL(baseURL).origin);
  await asIPhone(page, false);
  await page.goto('./');
  await expect(hint(page)).toBeVisible();
  await expect(hint(page)).toContainText('Add to Home Screen');
  expect(await page.evaluate(k => localStorage.getItem(k), KEY)).toBeNull();

  await page.reload(); // not dismissed yet: still there
  await expect(hint(page)).toBeVisible();

  const ok = hint(page).getByRole('button', { name: 'Got it' });
  await ok.focus(); // reachable by keyboard
  await page.keyboard.press('Enter');
  await expect(page.locator('#iosHint')).toBeHidden();
  expect(await page.evaluate(k => localStorage.getItem(k), KEY)).toBe('1');
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([KEY]); // nothing else is stored

  await page.reload();
  await page.waitForFunction(() => document.getElementById('preset').options.length > 0); // app started
  await expect(page.locator('#iosHint')).toBeHidden();
  expect(await w.cspViolations(page)).toEqual([]);
});

test('no hint in the home-screen app', async ({ page }) => {
  await asIPhone(page, true);
  await page.goto('./');
  await page.waitForFunction(() => document.getElementById('preset').options.length > 0);
  await expect(page.locator('#iosHint')).toBeHidden();
});

test('no hint on other browsers', async ({ page }) => {
  await page.goto('./');
  await page.waitForFunction(() => document.getElementById('preset').options.length > 0);
  await expect(page.locator('#iosHint')).toBeHidden();
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
});
