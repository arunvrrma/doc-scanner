// Every preset produces a valid A4 file inside its limits, on synthetic photos.
const { test, expect } = require('@playwright/test');
const { watch, addPhotos, setOptions, createScan, limits, pdfFacts, jfifDensity } = require('../helpers/app');

const A4_PT = ['0 0 595.28 841.89', '0 0 841.89 595.28'];

const PRESETS = [
  { preset: 'aadhaar', max: 2000 },
  { preset: 'passport', max: 1000 },
  { preset: 'nta', min: 50, max: 300 },
  { preset: 'k500', max: 500 },
  { preset: 'k300', max: 300 },
  { preset: 'k200', max: 200 },
  { preset: 'k100', max: 100 },
  { preset: 'k50', max: 50 },
  { preset: 'best' },
  { preset: 'custom', custom: { min: 30, max: 120 }, min: 30, max: 120 },
];

for (const p of PRESETS) {
  test(`preset ${p.preset}: one page, black & white PDF, within limits`, async ({ page, baseURL }, info) => {
    await page.goto('./');
    await addPhotos(page, ['page1']);
    await setOptions(page, { preset: p.preset, custom: p.custom, look: 'bw' });
    if (p.preset !== 'passport' && p.preset !== 'nta') await setOptions(page, { fmt: 'pdf' });
    const res = await createScan(page, `${info.project.name}-${p.preset}-bw`);
    expect(res.fits, res.info).toBe(true);
    expect(res.files).toHaveLength(1);
    const { minBytes, maxBytes } = limits(p);
    const size = res.files[0].bytes.length;
    expect(size).toBeGreaterThanOrEqual(minBytes);
    expect(size).toBeLessThanOrEqual(maxBytes);
    const facts = pdfFacts(res.files[0].bytes);
    expect(facts.header).toBe('%PDF-1.4');
    expect(facts.pages).toBe(1);
    expect(facts.mediaBoxes).toEqual([A4_PT[0]]);
  });
}

test('colour JPG under 300 KB fits and carries its DPI', async ({ page }, info) => {
  await page.goto('./');
  await addPhotos(page, ['page1']);
  await setOptions(page, { preset: 'k300', look: 'colour', fmt: 'jpg' });
  const res = await createScan(page, `${info.project.name}-k300-colour`);
  expect(res.fits, res.info).toBe(true);
  expect(res.files[0].name).toMatch(/\.jpg$/);
  expect(res.files[0].bytes.length).toBeLessThanOrEqual(300 * 1000);
  const [units, x, y] = jfifDensity(res.files[0].bytes);
  expect(units).toBe(1); // dots per inch
  expect(x).toBe(y);
  expect(x).toBeGreaterThanOrEqual(120);
});

test('two ID cards on one A4 sheet', async ({ page }, info) => {
  await page.goto('./');
  await addPhotos(page, ['card-front', 'card-back']);
  await setOptions(page, { preset: 'aadhaar', look: 'colour', fit: 'card', fmt: 'pdf' });
  const res = await createScan(page, `${info.project.name}-cards`);
  expect(res.fits, res.info).toBe(true);
  const facts = pdfFacts(res.files[0].bytes);
  expect(facts.pages).toBe(1);
  expect(facts.mediaBoxes).toEqual([A4_PT[0]]);
});

test('two pages make a two-page PDF', async ({ page }, info) => {
  await page.goto('./');
  await addPhotos(page, ['page1', 'page2']);
  await setOptions(page, { preset: 'aadhaar', look: 'grey', fmt: 'pdf' });
  const res = await createScan(page, `${info.project.name}-two-pages`);
  expect(res.fits, res.info).toBe(true);
  expect(pdfFacts(res.files[0].bytes).pages).toBe(2);
});
