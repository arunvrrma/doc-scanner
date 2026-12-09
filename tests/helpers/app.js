// Shared helpers for driving the app and inspecting its output.
const fs = require('fs');
const path = require('path');

const FIXTURES = path.join(__dirname, '..', '.fixtures');
const OUT = path.join(__dirname, '..', '.out');
const fx = name => path.join(FIXTURES, `${name}.jpg`);

/** Records every request and every CSP violation made by pages in the context. */
async function watch(context, origin) {
  const requests = [];
  const w = {
    requests,
    outsideOrigin: () => requests.filter(u => !u.startsWith(origin) && !u.startsWith('blob:') && !u.startsWith('data:')),
    cspViolations: page => page.evaluate(() => window.__csp || []),
  };
  context.on('request', r => requests.push(r.url()));
  await context.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return w;
}

/** Makes the page a phone or tablet for matchMedia: a coarse primary pointer. Works the same on
 *  Chromium and WebKit (their touch emulation does not agree), and must run before goto(). */
const asTouch = page => page.addInitScript(() => {
  const real = window.matchMedia.bind(window);
  window.matchMedia = q => /^\s*\(\s*pointer\s*:\s*coarse\s*\)\s*$/.test(q)
    ? { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }
    : real(q);
});

/** Makes the edge detection "not sure" about some pages, without touching the app: wraps Worker
 *  so that the n-th photo the worker loads reports confident = seq[n] (true, false or
 *  undefined). Must run before goto(). */
const confidenceSequence = (page, seq) => page.addInitScript(s => {
  const Native = window.Worker; let n = 0;
  window.Worker = class extends Native {
    set onmessage(fn) {
      super.onmessage = e => {
        const v = e.data && e.data.value;
        if (!v || !v.quad || !v.thumb) return fn.call(this, e); // only the load results
        const confident = s[n++];
        return fn.call(this, new MessageEvent('message', { data: { ...e.data, value: { ...v, confident } } }));
      };
    }
    get onmessage() { return super.onmessage; }
  };
}, seq);

const idle = page => page.waitForFunction(() => !document.getElementById('busy').classList.contains('on'));

async function addPhotos(page, names) {
  await page.setInputFiles('#file', names.map(fx));
  await page.waitForFunction(n => document.querySelectorAll('#pages .page').length === n, names.length);
  await idle(page);
}

/** Preset id, look (bw|grey|colour), fmt (pdf|jpg), fit (fill|keep|card), orient, custom {min,max}. */
async function setOptions(page, o = {}) {
  if (o.preset) await page.selectOption('#preset', o.preset);
  if (o.custom) { await page.fill('#cMin', String(o.custom.min)); await page.fill('#cMax', String(o.custom.max)); }
  for (const k of ['look', 'fit', 'orient', 'fmt']) {
    if (o[k]) await page.click(`label:has(input[name=${k}][value=${o[k]}])`);
  }
}

/** Presses Create scan; resolves with the result text and the downloaded files.
 *  o.name: typed into the file-name field before downloading. */
async function createScan(page, tag, o = {}) {
  await page.click('#go');
  await page.waitForFunction(() => !document.getElementById('result').hidden && document.querySelector('#resFiles a') && !document.getElementById('busy').classList.contains('on'), null, { timeout: 300_000 });
  const info = (await page.textContent('#resInfo')).trim();
  const fits = (await page.locator('#resInfo .stat.ok').count()) === 1;
  if (o.name !== undefined) { await page.fill('#fileName', o.name); await page.locator('#fileName').blur(); }
  fs.mkdirSync(OUT, { recursive: true });
  const files = [];
  for (const a of await page.$$('#resFiles a[download]')) {
    const [dl] = await Promise.all([page.waitForEvent('download'), a.click()]);
    const dest = path.join(OUT, `${tag}-${dl.suggestedFilename()}`);
    await dl.saveAs(dest);
    files.push({ name: dl.suggestedFilename(), path: dest, bytes: fs.readFileSync(dest) });
  }
  return { info, fits, files };
}

/** Size limits the way the app applies them: max in 1000-byte KB, min in 1024-byte KB. */
const limits = ({ min = 0, max = 0 }) => ({ minBytes: min * 1024, maxBytes: max ? max * 1000 : Infinity });

// ---- output inspection ----

const latin1 = buf => buf.toString('latin1');

function pdfFacts(buf) {
  const s = latin1(buf);
  return {
    header: s.slice(0, 8),
    pages: (s.match(/\/Type \/Page\b(?!s)/g) || []).length,
    mediaBoxes: [...new Set([...s.matchAll(/\/MediaBox \[([^\]]+)\]/g)].map(m => m[1].trim()))],
  };
}

/** [width, height] of every image XObject in a PDF. */
function pdfImageSizes(buf) {
  return [...latin1(buf).matchAll(/\/Subtype \/Image \/Width (\d+) \/Height (\d+)/g)].map(m => [Number(m[1]), Number(m[2])]);
}

/** Names of PDF keys and markers that would identify a person, device or tool. */
function pdfMetadataLeaks(buf) {
  const s = latin1(buf);
  return ['/Info', '/Metadata', '/Producer', '/Creator', '/Author', '/Title', '/Subject', '/Keywords', '/CreationDate', '/ModDate', '<x:xmpmeta', 'Exif', 'GPS']
    .filter(k => s.includes(k));
}

/** Walks the JPEG marker segments up to the scan data. */
function jpegSegments(buf) {
  if (buf[0] !== 0xFF || buf[1] !== 0xD8) throw new Error('not a JPEG');
  const segs = [];
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xFF) throw new Error(`bad marker at ${i}`);
    const marker = buf[i + 1];
    if (marker === 0xDA) break; // start of scan: entropy-coded data follows
    const len = buf.readUInt16BE(i + 2);
    segs.push({ marker, ident: latin1(buf.subarray(i + 4, i + 4 + 6)).replace(/\0.*$/, '') });
    i += 2 + len;
  }
  return segs;
}

/** APP1 (Exif / XMP), APP13 (Photoshop/IPTC) and any segment naming Exif or GPS. */
function jpegMetadataLeaks(buf) {
  const leaks = jpegSegments(buf)
    .filter(s => s.marker === 0xE1 || s.marker === 0xED || /Exif|XMP|http/.test(s.ident))
    .map(s => `0x${s.marker.toString(16)} ${s.ident}`);
  const head = latin1(buf.subarray(0, Math.min(buf.length, 65536)));
  for (const k of ['FakeCam', 'FakeModel', 'FakeOS', 'GPS']) if (head.includes(k)) leaks.push(k);
  return leaks;
}

/** [width, height] from the JPEG frame header (SOF0–SOF15, except DHT/JPG/DAC). */
function jpegFrameSize(buf) {
  let i = 2;
  while (i < buf.length) {
    const marker = buf[i + 1];
    if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
    if (marker === 0xDA) break;
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

/** JFIF density: [units, xDensity, yDensity] */
function jfifDensity(buf) {
  const app0 = jpegSegments(buf).find(s => s.marker === 0xE0);
  if (!app0) return null;
  return [buf[2 + 2 + 2 + 5 + 2], buf.readUInt16BE(2 + 2 + 2 + 5 + 3), buf.readUInt16BE(2 + 2 + 2 + 5 + 5)];
}

module.exports = { fx, watch, asTouch, confidenceSequence, idle, addPhotos, setOptions, createScan, limits, pdfFacts, pdfMetadataLeaks, jpegSegments, jpegMetadataLeaks, jfifDensity, pdfImageSizes, jpegFrameSize, OUT };
