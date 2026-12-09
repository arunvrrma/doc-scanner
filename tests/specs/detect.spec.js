// Edge-detection benchmark: synthetic photos with known corners (helpers/scenes.js), run
// through the detector, scored as the corner error over the page's diagonal.
//
// The scenes are drawn in the browser (no extra tooling) at the size the worker sees: the
// photo decoded to at most 3200 px. docs/detect.md has the scene list and the results.
// Each run writes .out/detect/<scene>.json and prints one line per scene.
//
// Synthetic scenes say little about real photos: they measure the detector's logic, not
// what a real phone camera, real tables and real light do to it.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

test.skip(({ browserName }) => browserName !== 'chromium', 'scenes use Chromium canvas features; detection itself is plain JS');
test.describe.configure({ mode: 'parallel' });

const SCENES_JS = fs.readFileSync(path.join(__dirname, '..', 'helpers', 'scenes.js'), 'utf8');
const OUT = path.join(__dirname, '..', '.out', 'detect');
const OK_ERROR = 0.02; // every corner within 2% of the page diagonal

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Sorts a quad into tl, tr, br, bl by position (the order the app uses). */
function order(q) {
  const s = q.map(p => p[0] + p[1]), d = q.map(p => p[0] - p[1]);
  return [q[s.indexOf(Math.min(...s))], q[d.indexOf(Math.max(...d))], q[s.indexOf(Math.max(...s))], q[d.indexOf(Math.min(...d))]];
}
/** Largest corner error of quad vs truth, as a fraction of the truth's mean diagonal. */
function cornerError(quad, truth) {
  const diag = (dist(truth[0], truth[2]) + dist(truth[1], truth[3])) / 2, a = order(quad), t = order(truth);
  const errs = a.map((p, i) => dist(p, t[i]) / diag);
  return { max: Math.max(...errs), errs };
}
const isFull = (q, W, H) => { // the fallback: the whole frame less a 2% margin
  const m = 0.02, f = [[W * m, H * m], [W * (1 - m), H * m], [W * (1 - m), H * (1 - m)], [W * m, H * (1 - m)]];
  return q.every((p, k) => Math.abs(p[0] - f[k][0]) < 1e-6 && Math.abs(p[1] - f[k][1]) < 1e-6);
};

/** A blank page on the app's origin (so modules import, with no CSP), with the scene maker loaded. */
async function blank(page) {
  await page.route('**/__bench.html', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>bench</title>' }));
  await page.goto('/__bench.html');
  await page.addScriptTag({ content: SCENES_JS });
}

/** Draws a scene and runs the detector named by `which` on it, in the page. */
function detectIn(page, id, which) {
  return page.evaluate(async ({ id, which }) => {
    const s = await Scenes.make(id), mod = await import('/js/detect.js');
    const t0 = performance.now();
    let r;
    if (which === 'legacy') { const quad = mod.detectQuad(s.canvas); r = { quad }; } else { r = await mod.detectDocument(s.canvas); }
    return { ms: performance.now() - t0, W: s.W, H: s.H, truth: s.truth, ...r };
  }, { id, which });
}

const SCENES = [
  'easy', 'low_contrast', 'very_low_contrast', 'shade_gradient', 'cast_shadow', 'wood_clutter', 'tiles_lines',
  'rotated_35', 'strong_perspective', 'finger_edge', 'finger_corner', 'fills_frame', 'partly_out', 'id_card',
  'id_card_dark', 'jpeg_noise', 'no_document',
];

for (const id of SCENES) {
  test(`detect: ${id}`, async ({ page }) => {
    test.setTimeout(180_000);
    await blank(page);
    const info = (await page.evaluate(() => Scenes.list)).find(s => s.id === id);
    const r = await detectIn(page, id, 'legacy');
    const found = !isFull(r.quad, r.W, r.H);
    const err = r.truth ? cornerError(r.quad, r.truth) : null;
    const row = { id, desc: info.desc, expect: info.expect, which: 'legacy', found, err: err && +err.max.toFixed(4), ok: !!err && err.max <= OK_ERROR, ms: Math.round(r.ms), quad: r.quad, truth: r.truth };
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `${id}-legacy.json`), JSON.stringify(row, null, 1));
    console.log(`legacy ${id.padEnd(20)} found=${found} err=${row.err} ok=${row.ok} ${row.ms} ms`);
    expect(r.truth === null || r.truth.length === 4, 'the scene has four true corners or none').toBe(true);
  });
}
