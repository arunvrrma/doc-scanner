// Edge-detection benchmark: synthetic photos with known corners (helpers/scenes.js), run
// through both detectors and scored as the corner error over the page's diagonal.
//
//   legacy  detectQuad (js/detect.js): the live viewfinder's detector, 400 px, no confidence
//   hq      detectDocument (js/edges.js): the detector the worker runs on the finished photo
//
// The scenes are drawn in the browser (no extra tooling) at the size the worker sees: the
// photo decoded to at most 3200 px. docs/detect.md has the scene list and the results.
// Each run writes .out/detect/<scene>-<detector>.json and prints one line per scene.
//
// What is asserted: the hq detector finds every scene whose page it can find to within 2% of
// the page's diagonal, says "not confident" (and falls back to the whole frame, or, for a
// choice between two readings, a best guess) on the others, and is never confidently wrong
// on a named scene. The legacy detector is only measured. Synthetic scenes say little about
// real photos: they measure the detector's logic, not what a real phone camera, real tables
// and real light do to it.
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
  return Math.max(...a.map((p, i) => dist(p, t[i]) / diag));
}
const isFull = (q, W, H) => { // the fallback: the whole frame less a 2% margin
  const m = 0.02, f = [[W * m, H * m], [W * (1 - m), H * m], [W * (1 - m), H * (1 - m)], [W * m, H * (1 - m)]];
  return q.every((p, k) => Math.abs(p[0] - f[k][0]) < 1e-6 && Math.abs(p[1] - f[k][1]) < 1e-6);
};
const inOrder = q => order(q).every((p, i) => p[0] === q[i][0] && p[1] === q[i][1]);

/** A blank page on the app's origin (so modules import, with no CSP), with the scene maker loaded. */
async function blank(page) {
  await page.route('**/__bench.html', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>bench</title>' }));
  await page.goto('/__bench.html');
  await page.addScriptTag({ content: SCENES_JS });
}

/** Draws a scene (a name, or a random seed as {seed}) and runs both detectors on it, in the page. */
function detectIn(page, id) {
  return page.evaluate(async ({ id }) => {
    const spec = typeof id === 'object' ? Scenes.random(id.seed) : id;
    const s = await Scenes.make(spec);
    const legacy = await import('/js/detect.js'), hq = await import('/js/edges.js');
    let t0 = performance.now();
    const old = { quad: legacy.detectQuad(s.canvas), ms: performance.now() - t0 };
    t0 = performance.now();
    const now = hq.detectDocument(s.canvas); now.ms = performance.now() - t0; // the first call: a cold JIT
    const warm = [];
    for (let i = 0; i < 4; i++) { t0 = performance.now(); hq.detectDocument(s.canvas); warm.push(performance.now() - t0); }
    now.warmMs = warm.sort((a, b) => a - b)[2];
    return { W: s.W, H: s.H, truth: s.truth, legacy: old, hq: now };
  }, { id });
}

const row = (r, which, id, info) => {
  const d = r[which], found = which === 'hq' ? d.confident : !isFull(d.quad, r.W, r.H);
  const err = r.truth ? cornerError(d.quad, r.truth) : null;
  return {
    id, desc: info && info.desc, expect: info && info.expect, which, found, err: err === null ? null : +err.toFixed(4), ok: err !== null && err <= OK_ERROR,
    guess: which === 'hq' && !d.confident && !isFull(d.quad, r.W, r.H), ms: Math.round(d.ms), warmMs: d.warmMs && Math.round(d.warmMs), quad: d.quad, truth: r.truth,
  };
};

// Named scenes. The first 17 were used while the detector was tuned; the 8 after them were
// added afterwards and nothing was adjusted for them (but the detector was then changed twice
// more, see docs/detect.md).
const SCENES = [
  'easy', 'low_contrast', 'very_low_contrast', 'shade_gradient', 'cast_shadow', 'wood_clutter', 'tiles_lines',
  'rotated_35', 'strong_perspective', 'finger_edge', 'finger_corner', 'fills_frame', 'partly_out', 'id_card',
  'id_card_dark', 'jpeg_noise', 'low_contrast_shadow', 'noisy_low_contrast', 'yellow_pad_wood', 'dark_booklet',
  'small_page_clutter', 'two_thumbs', 'landscape_page', 'thumb_corner_shadow', 'no_document',
];
// Scenes the hq detector is known not to get right, and what it does about them: the page's own
// edge and the edge of a shadow across it are about equally good readings, so it says so.
const KNOWN_MISS = { low_contrast_shadow: 'not confident (two readings: the page edge or a shadow edge)' };

for (const id of SCENES) {
  test(`detect: ${id}`, async ({ page }) => {
    test.setTimeout(180_000);
    await blank(page);
    const info = (await page.evaluate(() => Scenes.list)).find(s => s.id === id);
    const r = await detectIn(page, id);
    fs.mkdirSync(OUT, { recursive: true });
    for (const which of ['legacy', 'hq']) {
      const x = row(r, which, id, info);
      fs.writeFileSync(path.join(OUT, `${id}-${which}.json`), JSON.stringify(x, null, 1));
      console.log(`${which.padEnd(6)} ${id.padEnd(22)} found=${x.found} err=${x.err} ok=${x.ok} guess=${x.guess} ${x.ms} ms (warm ${x.warmMs})`);
    }
    const hq = row(r, 'hq', id, info);
    expect(inOrder(r.hq.quad), 'corners are in tl, tr, br, bl order').toBe(true);
    if (info.expect === 'fallback') {
      expect(r.hq.confident, 'no usable page: not confident').toBe(false);
      expect(isFull(r.hq.quad, r.W, r.H), 'and the whole frame as the quad').toBe(true);
    } else if (KNOWN_MISS[id]) {
      expect(r.hq.confident, KNOWN_MISS[id]).toBe(false);
    } else {
      expect(r.hq.confident, 'the page is found with confidence').toBe(true);
      expect(hq.err, `every corner within ${OK_ERROR * 100}% of the diagonal`).toBeLessThanOrEqual(OK_ERROR);
    }
    expect(r.hq.warmMs, 'detection on a 3200 px photo, warm, in ms').toBeLessThan(250);
  });
}

// Random scenes: pose, table, paper, light, thumb, pen and JPEG noise drawn at random, the page
// always fully in the frame. Seeds 41 to 100 were not looked at while the detector was tuned.
const SWEEP = { from: 41, to: 101, minOkShare: 0.8, maxWrongShare: 0.06 };
test(`detect: ${SWEEP.to - SWEEP.from} random scenes`, async ({ page }) => {
  test.setTimeout(600_000);
  await blank(page);
  const tally = { legacy: { n: 0, ok: 0, wrong: 0, unsure: 0 }, hq: { n: 0, ok: 0, wrong: 0, unsure: 0 } }, bad = [];
  for (let seed = SWEEP.from; seed < SWEEP.to; seed++) {
    const r = await detectIn(page, { seed });
    for (const which of ['legacy', 'hq']) {
      const x = row(r, which, `random-${seed}`), t = tally[which], sure = which === 'hq' ? r.hq.confident : x.found;
      t.n++;
      if (x.ok) t.ok++;
      if (!sure) t.unsure++; else if (!x.ok) { t.wrong++; if (which === 'hq') bad.push(seed); }
    }
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'sweep.json'), JSON.stringify({ ...SWEEP, tally, confidentWrongSeeds: bad }, null, 1));
  console.log(`random scenes ${SWEEP.from}-${SWEEP.to - 1}: ${JSON.stringify(tally)} confident-wrong hq seeds: ${bad}`);
  expect(tally.hq.ok / tally.hq.n, 'share of random scenes with every corner within 2%').toBeGreaterThanOrEqual(SWEEP.minOkShare);
  expect(tally.hq.wrong / tally.hq.n, 'share that are wrong but confident').toBeLessThanOrEqual(SWEEP.maxWrongShare);
  expect(tally.hq.ok, 'better than the legacy detector').toBeGreaterThan(tally.legacy.ok);
});

// The worker runs the detector on the decoded photo and hands `confident` to the page.
test('the worker returns corners and confident for a photo', async ({ page }) => {
  test.setTimeout(180_000);
  await blank(page);
  const run = id => page.evaluate(async id => {
    const s = await Scenes.make(id), blob = await s.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    const w = new Worker('/js/pipeline.worker.js', { type: 'module' });
    const msg = await new Promise((res, rej) => { w.onmessage = e => res(e.data); w.onerror = e => rej(new Error(e.message)); w.postMessage({ id: 1, op: 'load', file: blob }); });
    w.terminate();
    return { error: msg.error, w: msg.value && msg.value.w, h: msg.value && msg.value.h, quad: msg.value && msg.value.quad, confident: msg.value && msg.value.confident, thumb: !!(msg.value && msg.value.thumb), truth: s.truth };
  }, id);
  const found = await run('wood_clutter');
  expect(found.error).toBeUndefined();
  expect(found.confident).toBe(true);
  expect(found.thumb).toBe(true);
  expect(cornerError(found.quad, found.truth)).toBeLessThanOrEqual(OK_ERROR);
  const none = await run('no_document');
  expect(none.error).toBeUndefined();
  expect(none.confident).toBe(false);
  expect(isFull(none.quad, none.w, none.h)).toBe(true);
});
