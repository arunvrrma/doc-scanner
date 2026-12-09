// Accessibility (M4): axe finds no serious or critical issue in the app's main states, at 360 and
// 1000 px wide, in light and dark mode; and every interactive target is at least 44 × 44 px at
// 360 px.
//
// axe-core (a dev dependency) is evaluated in the page by Playwright, which is not subject to
// the page's CSP, so the app's strict CSP stays on (no bypassCSP) and the test also checks
// that running axe caused no CSP violation. The app itself never loads axe.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { watch } = require('../helpers/app');
const { STATES } = require('../helpers/states');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const WIDTHS = [360, 1000];
const HEIGHT = 800;

/** Runs axe on the page as it is; returns all violations, worst first. */
async function axe(page) {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(AXE);
  const res = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  const order = ['critical', 'serious', 'moderate', 'minor'];
  return res.violations
    .map(v => ({ id: v.id, impact: v.impact, help: v.help, targets: v.nodes.map(n => n.target.join(' ')) }))
    .sort((a, b) => order.indexOf(a.impact) - order.indexOf(b.impact));
}

for (const scheme of ['light', 'dark']) {
  test.describe(`axe, ${scheme} mode`, () => {
    for (const [name, state] of Object.entries(STATES)) {
      test(`${name}: no serious or critical issues at ${WIDTHS.join(' and ')} px`, async ({ page, context, baseURL, browserName }, info) => {
        test.skip(state.chromiumOnly && browserName !== 'chromium', 'uses the Chromium fake camera');
        const w = await watch(context, new URL(baseURL).origin);
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width: WIDTHS[0], height: HEIGHT });
        await state.setup(page, info);
        expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(scheme === 'dark');
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: HEIGHT });
          await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
          const all = await axe(page);
          const bad = all.filter(v => v.impact === 'serious' || v.impact === 'critical');
          const rest = all.filter(v => !bad.includes(v)).map(v => `${v.id} (${v.impact})`);
          console.log(`axe ${info.project.name} ${scheme} ${name} ${width}px: ${bad.length} serious/critical; others: ${rest.join(', ') || 'none'}`);
          expect(bad, JSON.stringify(bad, null, 2)).toEqual([]);
        }
        expect(await w.cspViolations(page)).toEqual([]);
      });
    }
  });
}

/** Every visible, interactive element that is not exempt, with its size. */
const targets = page => page.evaluate(() => {
  const sel = 'button, a[href], input:not([type=hidden]), select, textarea, [tabindex]:not([tabindex="-1"]), [role=button]';
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    if (el.closest('[inert]')) continue; // behind an open overlay: not a target now
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (!r.width || !r.height || cs.visibility !== 'visible') continue; // not shown
    if (el.closest('#busy') && !document.getElementById('busy').classList.contains('on')) continue;
    const name = el.getAttribute('aria-label') || el.id || el.name || el.textContent.trim().slice(0, 40);
    out.push({ name: `${el.tagName.toLowerCase()} ${name}`, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 });
  }
  return out;
});

test.describe('target size at 360 px', () => {
  for (const [name, state] of Object.entries(STATES)) {
    test(`${name}: every interactive target is at least 44 × 44 px`, async ({ page, browserName }, info) => {
      test.skip(state.chromiumOnly && browserName !== 'chromium', 'uses the Chromium fake camera');
      await page.setViewportSize({ width: 360, height: HEIGHT });
      await state.setup(page, info);
      const all = await targets(page);
      expect(all.length).toBeGreaterThan(0);
      const small = all.filter(t => t.w < 44 || t.h < 44);
      console.log(`targets ${info.project.name} ${name}: ${all.length} checked, smallest ${Math.min(...all.map(t => t.w))} × ${Math.min(...all.map(t => t.h))} px`);
      expect(small, JSON.stringify(small)).toEqual([]);
      // nothing sticks out sideways at 360 px
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    });
  }
});

test('dark mode: the page is dark, and the scan previews stay on white', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await STATES.result.setup(page, info);
  const bg = sel => page.locator(sel).first().evaluate(el => getComputedStyle(el).backgroundColor);
  expect(await bg('body')).toBe('rgb(17, 17, 19)');
  expect(await bg('#result')).toBe('rgb(28, 28, 31)');
  expect(await bg('#resPreview img')).toBe('rgb(255, 255, 255)');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('light dark');
});

test('segmented options are focusable radios with a visible focus ring', async ({ page }) => {
  await page.goto('./');
  await page.waitForFunction(() => document.getElementById('preset').options.length > 0);
  for (const g of ['look', 'fit', 'orient', 'fmt']) {
    const group = page.getByRole('radiogroup', { name: await page.locator(`#${g}Lbl`).textContent() });
    await expect(group.getByRole('radio')).not.toHaveCount(0);
  }
  // reached with the keyboard (Tab from the preset menu, past the source link), the segment shows the ring
  const ring = v => page.locator(`input[name=look][value=${v}] + span`).evaluate(s => getComputedStyle(s).outlineStyle + ' ' + getComputedStyle(s).outlineWidth);
  await page.locator('#preset').focus();
  for (let i = 0; i < 5 && !(await page.evaluate(() => document.activeElement.name === 'look')); i++) await page.keyboard.press('Tab');
  await expect(page.locator('input[name=look][value=bw]')).toBeFocused();
  expect(await ring('bw')).toBe('solid 3px');
  await page.keyboard.press('ArrowRight'); // the arrow keys choose, and the ring follows
  await expect(page.locator('input[name=look][value=grey]')).toBeChecked();
  await expect(page.locator('input[name=look][value=grey]')).toBeFocused();
  expect(await ring('grey')).toBe('solid 3px');
  await expect(page.locator('#look')).toHaveClass(/\bkbd\b/); // the ring's fallback for WebKit
  await page.keyboard.press('Tab'); // leaving the group ends it
  await expect(page.locator('#look')).not.toHaveClass(/\bkbd\b/);
  expect(await ring('bw')).toBe('none 3px');
  await expect(page.getByRole('combobox', { name: 'Upload requirement' })).toBeVisible(); // <label for>
  await expect(page.getByRole('button', { name: 'Choose photos', exact: true })).toBeVisible();
});
