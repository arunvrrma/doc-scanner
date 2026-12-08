// Privacy is the product: nothing leaves the origin, and the CSP is never violated.
const { test, expect } = require('@playwright/test');
const { watch, addPhotos, setOptions, createScan } = require('../helpers/app');

test('a full scan makes no request outside the app origin and no CSP violation', async ({ page, context, baseURL }, info) => {
  const origin = new URL(baseURL).origin;
  const w = await watch(context, origin);
  const blocked = [];
  // Fail closed: anything that is not the app's own origin (or an in-page blob/data URL) is aborted and recorded.
  await context.route(u => { const s = u.toString(); return !s.startsWith(origin) && !s.startsWith('blob:') && !s.startsWith('data:'); }, route => { blocked.push(route.request().url()); route.abort(); });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  await page.goto('./');
  await addPhotos(page, ['page1', 'card-front']);
  await setOptions(page, { preset: 'k300', look: 'colour', fmt: 'jpg' });
  const res = await createScan(page, `${info.project.name}-privacy`);
  expect(res.fits, res.info).toBe(true);

  expect(blocked).toEqual([]);
  expect(w.outsideOrigin()).toEqual([]);
  expect(await w.cspViolations(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('the CSP is the strict one and the page loads nothing external', async ({ page }) => {
  await page.goto('./');
  const csp = await page.getAttribute('meta[http-equiv="Content-Security-Policy"]', 'content');
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("connect-src 'self'");
  expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*|https?:/);
  expect(await page.getAttribute('meta[name=referrer]', 'content')).toBe('no-referrer');
  // no inline scripts, styles or handlers
  expect(await page.locator('script:not([src])').count()).toBe(0);
  expect(await page.locator('style').count()).toBe(0);
  expect(await page.locator('[style]').count()).toBe(0);
});
