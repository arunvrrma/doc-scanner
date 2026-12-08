// Golden tests: every preset × look × file type on the synthetic photos, compared with the
// values recorded from the baseline app (tests/golden/<browser>.json).
//
// Each run writes what it saw to .out/golden-<browser>/. To re-record after an intended
// change (or a browser upgrade), run the tests and then: node golden/record.js <browser>
// WebKit can't run on every machine: CI prints its values in the step "Print what the golden
// tests saw"; copy them into golden/webkit.json.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { watch, addPhotos, setOptions, createScan, limits, pdfFacts, pdfImageSizes, jpegFrameSize, jfifDensity, OUT } = require('../helpers/app');

test.describe.configure({ mode: 'parallel' });

const A4_PT = { port: '0 0 595.28 841.89', land: '0 0 841.89 595.28' };

// Limits per preset, as the app states them (KB). Custom is set to 30–120 KB.
const PRESETS = {
  aadhaar: { max: 2000 },
  passport: { max: 1000, pdfOnly: true },
  nta: { min: 50, max: 300, pdfOnly: true },
  k500: { max: 500 },
  k300: { max: 300 },
  k200: { max: 200 },
  k100: { max: 100 },
  k50: { max: 50 },
  best: {},
  custom: { min: 30, max: 120, custom: { min: 30, max: 120 } },
};

const CASES = [];
for (const [preset, lim] of Object.entries(PRESETS)) {
  for (const look of ['bw', 'grey', 'colour']) {
    for (const fmt of lim.pdfOnly ? ['pdf'] : ['pdf', 'jpg']) {
      CASES.push({ key: `${preset}-${look}-${fmt}`, photos: ['page1'], preset, look, fmt });
    }
  }
}
// The baseline can't fit these, and says so ("could not fit the limit"): a thresholded page
// compresses badly as JPEG. The golden keeps them so a change in either direction shows up.
const MISSES = new Set(['k50-bw-jpg']);

CASES.push(
  { key: 'two-pages-grey-pdf', photos: ['page1', 'page2'], preset: 'aadhaar', look: 'grey', fmt: 'pdf' },
  { key: 'two-pages-colour-jpg', photos: ['page1', 'page2'], preset: 'k300', look: 'colour', fmt: 'jpg' },
  { key: 'cards-colour-pdf', photos: ['card-front', 'card-back'], preset: 'aadhaar', look: 'colour', fmt: 'pdf', fit: 'card' },
  { key: 'card-keep-match-bw-pdf', photos: ['card-front'], preset: 'k200', look: 'bw', fmt: 'pdf', fit: 'keep', orient: 'auto' },
);

/** The facts a golden records. Sizes are in bytes; quality is the JPEG quality in percent, or null for 1-bit. */
function facts(c, res) {
  const info = res.info;
  const dpi = Number((info.match(/(\d+) DPI/) || [])[1]);
  const q = info.match(/JPEG quality (\d+)%/);
  const out = {
    fits: res.fits,
    padded: /padded to the minimum/.test(info),
    dpi,
    quality: q ? Number(q[1]) : null,
    files: res.files.length,
    bytes: res.files.map(f => f.bytes.length),
  };
  if (c.fmt === 'pdf') {
    const p = pdfFacts(res.files[0].bytes);
    Object.assign(out, { header: p.header, pages: p.pages, mediaBoxes: p.mediaBoxes, images: pdfImageSizes(res.files[0].bytes) });
  } else {
    out.pages = res.files.length;
    out.images = res.files.map(f => jpegFrameSize(f.bytes));
    out.density = res.files.map(f => jfifDensity(f.bytes));
  }
  return out;
}

const goldenFile = browser => path.join(__dirname, '..', 'golden', `${browser}.json`);
const loadGolden = browser => (fs.existsSync(goldenFile(browser)) ? JSON.parse(fs.readFileSync(goldenFile(browser), 'utf8')) : {});

// Tolerances: the layout and the DPI ladder are exact; encoder output may drift a little
// between browser versions.
const BYTES_TOLERANCE = 0.10;
const QUALITY_TOLERANCE = 5; // percentage points

for (const c of CASES) {
  test(`golden ${c.key}`, async ({ page, context, baseURL }, info) => {
    const browser = info.project.name;
    const w = await watch(context, new URL(baseURL).origin);
    await page.goto('./');
    await addPhotos(page, c.photos);
    await setOptions(page, { preset: c.preset, custom: PRESETS[c.preset]?.custom, look: c.look, fit: c.fit, orient: c.orient, fmt: c.fmt });
    const res = await createScan(page, `${browser}-golden-${c.key}`);
    const got = facts(c, res);

    const dir = path.join(OUT, `golden-${browser}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${c.key}.json`), JSON.stringify(got, null, 2) + '\n');

    // Independent of the golden: A4 pages, at the stated DPI, inside the preset's limits.
    const { minBytes, maxBytes } = limits(PRESETS[c.preset] || {});
    expect(got.fits, res.info).toBe(!MISSES.has(c.key));
    if (got.fits) {
      for (const b of got.bytes) {
        expect(b).toBeGreaterThanOrEqual(minBytes);
        expect(b).toBeLessThanOrEqual(maxBytes);
      }
    }
    expect(got.dpi).toBeGreaterThan(0);
    if (c.fmt === 'pdf') {
      expect(got.header).toBe('%PDF-1.4');
      for (const m of got.mediaBoxes) expect(Object.values(A4_PT)).toContain(m);
    } else {
      const a4 = [Math.round(210 / 25.4 * got.dpi), Math.round(297 / 25.4 * got.dpi)];
      for (const [w, h] of got.images) expect([w, h].sort((x, y) => x - y)).toEqual(a4);
      for (const d of got.density) expect(d).toEqual([1, got.dpi, got.dpi]);
    }

    expect(await w.cspViolations(page)).toEqual([]);

    // Against the golden recorded from the baseline.
    const want = loadGolden(browser)[c.key];
    expect(want, `no golden for ${browser} ${c.key}: see the header of this file`).toBeTruthy();
    const exact = ({ bytes, quality, ...rest }) => rest;
    expect(exact(got)).toEqual(exact(want));
    expect(got.quality === null).toBe(want.quality === null);
    if (want.quality !== null) expect(Math.abs(got.quality - want.quality)).toBeLessThanOrEqual(QUALITY_TOLERANCE);
    got.bytes.forEach((b, i) => {
      expect(Math.abs(b - want.bytes[i]) / want.bytes[i], `file ${i + 1}: ${b} bytes, golden ${want.bytes[i]}`).toBeLessThanOrEqual(BYTES_TOLERANCE);
    });
  });
}
