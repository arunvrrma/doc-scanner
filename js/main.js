// UI state and wiring: the page list, corner editor, settings, result and service worker.
// The pixels are handled in js/pipeline.worker.js; this thread keeps each page as the
// original photo plus its corners and rotation, and small images to show.
import { PRESETS, byteLimits, defaultStem, cleanStem, fileNames } from './presets.js';
import { fullQuad, orderQuad, rotateQuadCW, turnQuad, turnedSize } from './geometry.js';
import { openCamera } from './capture.js';

/* ---------- state ---------- */
// {file, name, w, h (the photo, at most 3200 px, unturned), rot (quarter turns clockwise),
//  quad:[[x,y]x4] (tl,tr,br,bl, on the turned photo), auto (detected quad, unturned),
//  thumb (small canvas or ImageBitmap of the turned photo)}
const pages = [];
let lastUrls = [];
const EDIT_MAX = 2048; // longest side of the photo shown in the corner editor

const $ = id => document.getElementById(id);
const radio = name => document.querySelector(`input[name=${name}]:checked`).value;
const busy = (on, text = 'Working…', cancellable = false) => {
  $('busyText').textContent = text; $('cancel').hidden = !cancellable; $('busy').classList.toggle('on', on);
};
const note = m => { $('msg').textContent = m; $('msg').hidden = !m; };

/* ---------- the pipeline worker ---------- */
class Cancelled extends Error { constructor() { super('Cancelled'); } }
let worker = null, nextId = 1;
const pending = new Map();
const stopAll = err => { for (const p of pending.values()) p.reject(err); pending.clear(); };
function call(op, args, onProgress) {
  if (!worker) {
    worker = new Worker(new URL('./pipeline.worker.js', import.meta.url), { type:'module' });
    worker.onmessage = ({ data }) => {
      const p = pending.get(data.id); if (!p) return;
      if ('progress' in data) { p.onProgress?.(data.progress); return; }
      pending.delete(data.id);
      if ('error' in data) p.reject(new Error(data.error)); else p.resolve(data.value);
    };
    // a worker that fails to start or runs out of memory: start a fresh one next time
    worker.onerror = e => { e.preventDefault(); worker.terminate(); worker = null; stopAll(new Error(e.message || 'the image worker stopped')); };
  }
  const id = nextId++;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject, onProgress }); worker.postMessage({ id, op, ...args }); });
}
const stopWorker = () => { if (worker) worker.terminate(); worker = null; };
$('cancel').onclick = () => { stopWorker(); stopAll(new Cancelled()); };

const turnCW = src => {
  const c = document.createElement('canvas'); c.width = src.height; c.height = src.width;
  const x = c.getContext('2d'); x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(src, 0, 0); return c;
};
const release = im => { if (im && im.close) im.close(); else if (im) im.width = im.height = 0; };

/* ---------- loading photos ---------- */
// Chosen photos and camera shots take the same path: each Blob goes to the worker, which
// decodes it, finds the corners and makes a thumbnail. The page keeps the Blob itself.
async function addPhotos(files) {
  if (!files.length) return;
  note('');
  const skipped = [];
  try {
    for (const [i, f] of files.entries()) {
      busy(true, files.length > 1 ? `Reading photo ${i + 1} of ${files.length}…` : 'Reading the photo…', true);
      try {
        const r = await call('load', { file: f });
        pages.push({ file: f, name: f.name, w: r.w, h: r.h, rot: 0, quad: r.quad, auto: r.quad, thumb: r.thumb });
      } catch (err) {
        if (err instanceof Cancelled) throw err;
        skipped.push(f.name);
      }
    }
  } catch (err) { if (!(err instanceof Cancelled)) throw err; }
  stopWorker(); // gives its memory back between jobs
  busy(false); renderPages();
  if (skipped.length) note(skippedNote(skipped, files, pages.length > 0));
}
const fromInput = e => { const files = [...e.target.files]; e.target.value = ''; addPhotos(files); };
$('file').addEventListener('change', fromInput);
$('camFile').addEventListener('change', fromInput); // the camera app, when the viewfinder can't run
$('camBtn').onclick = () => openCamera({ onDone: addPhotos });

/* ---------- photos the browser can't open ---------- */
// HEIC/HEIF (the default on many phones) decodes only in some browsers, so name it plainly.
const isHeic = f => /^image\/hei[cf](-sequence)?$/i.test(f.type) || /\.(heic|heif|hif)$/i.test(f.name);
/** The note for skipped photos: names = the skipped names, files = the File objects chosen. */
function skippedNote(names, files, othersAdded) {
  const list = ns => ns.map(n => `“${n}”`).join(', ');
  const they = ns => ns.length > 1 ? 'they were' : 'it was';
  const heic = names.filter(n => isHeic(files.find(f => f.name === n) || { type:'', name:n }));
  const other = names.filter(n => !heic.includes(n));
  const parts = [];
  if (heic.length) parts.push(`${list(heic)} ${heic.length > 1 ? 'are HEIC photos' : 'is a HEIC photo'}, a format this browser can't open, so ${they(heic)} skipped. Set the camera to save JPEG instead (on iPhone: Settings → Camera → Formats → Most Compatible), or add a JPEG copy of the photo.`);
  if (other.length) parts.push(`Could not read ${list(other)}, so ${they(other)} skipped. The file may be damaged, or in a format this browser can't open: JPEG and PNG photos work.`);
  if (othersAdded) parts.push('The other photos were added.');
  return parts.join(' ');
}

function alertMsg(m) { out = null; $('nameBox').hidden = true; $('shareMsg').hidden = true; $('result').hidden = false; $('resInfo').textContent = ''; const sp = document.createElement('span'); sp.className = 'bad'; sp.textContent = m; $('resInfo').appendChild(sp); $('resFiles').innerHTML = ''; $('resPreview').innerHTML = ''; }

/* ---------- page list ---------- */
function renderPages() {
  const box = $('pages'); box.innerHTML = '';
  pages.forEach((p, i) => {
    const d = document.createElement('div'); d.className = 'page';
    const c = document.createElement('canvas'), t = p.thumb;
    const s = t.width / turnedSize(p.w, p.h, p.rot)[0];
    c.width = t.width; c.height = t.height;
    const x = c.getContext('2d'); x.drawImage(t, 0, 0);
    x.strokeStyle = '#1f6feb'; x.lineWidth = 3; x.beginPath();
    p.quad.forEach(([qx, qy], k) => k ? x.lineTo(qx * s, qy * s) : x.moveTo(qx * s, qy * s)); x.closePath(); x.stroke();
    d.appendChild(c);
    const lbl = document.createElement('div'); lbl.className = 'muted'; lbl.textContent = 'Page ' + (i + 1); d.appendChild(lbl);
    const r = document.createElement('div'); r.className = 'row';
    const mk = (t, fn, title) => { const b = document.createElement('button'); b.textContent = t; b.title = title || t; b.onclick = fn; r.appendChild(b); };
    mk('Corners', () => openEditor(i), 'Adjust corners');
    if (i > 0) mk('↑', () => { [pages[i - 1], pages[i]] = [pages[i], pages[i - 1]]; renderPages(); }, 'Move up');
    mk('✕', () => { release(pages.splice(i, 1)[0].thumb); renderPages(); }, 'Remove');
    d.appendChild(r); box.appendChild(d);
  });
  $('go').disabled = !pages.length;
}

/* ---------- corner editor ---------- */
// ed.img is the turned photo at up to EDIT_MAX px; ed.W × ed.H is the turned photo's size in
// the pixels the quad uses, and ed.k = ed.img.width / ed.W.
let ed = null;
async function openEditor(i) {
  const p = pages[i];
  busy(true, 'Opening the photo…');
  let img;
  try { img = await call('view', { file: p.file, rot: p.rot, max: EDIT_MAX }); }
  catch (err) { busy(false); note('Could not open the photo: ' + err.message); return; }
  finally { stopWorker(); }
  busy(false);
  const [W, H] = turnedSize(p.w, p.h, p.rot);
  ed = { i, quad: p.quad.map(v => v.slice()), rot: p.rot, img, W, H, k: img.width / W };
  $('editor').classList.add('on');
  layoutEditor();
}
function layoutEditor() {
  const wrap = $('edWrap'), c = $('edCanvas');
  wrap.querySelectorAll('.handle').forEach(h => h.remove());
  const W = wrap.clientWidth - 40, H = wrap.clientHeight - 40;
  const s = Math.min(W / ed.W, H / ed.H);
  c.width = Math.round(ed.W * s); c.height = Math.round(ed.H * s);
  ed.scale = s;
  ed.handles = ed.quad.map((pt, k) => {
    const h = document.createElement('div'); h.className = 'handle'; wrap.appendChild(h);
    h.addEventListener('pointerdown', ev => { h.setPointerCapture(ev.pointerId); ed.drag = k; ev.preventDefault(); });
    h.addEventListener('pointermove', ev => { if (ed.drag !== k) return; moveHandle(k, ev); });
    const end = () => { ed.drag = null; $('loupe').style.display = 'none'; };
    h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
    return h;
  });
  drawEditor();
}
function moveHandle(k, ev) {
  const r = $('edCanvas').getBoundingClientRect();
  const x = Math.max(0, Math.min(r.width, ev.clientX - r.left)), y = Math.max(0, Math.min(r.height, ev.clientY - r.top));
  ed.quad[k] = [x / ed.scale, y / ed.scale];
  drawEditor();
  // magnifier
  const L = $('loupe'), lx = L.getContext('2d'), z = 3, sz = 110;
  const sx = ed.quad[k][0], sy = ed.quad[k][1];
  const regionSrc = sz / (z * ed.scale); // photo pixels shown in the loupe
  lx.fillStyle = '#000'; lx.fillRect(0, 0, sz, sz);
  lx.drawImage(ed.img, (sx - regionSrc / 2) * ed.k, (sy - regionSrc / 2) * ed.k, regionSrc * ed.k, regionSrc * ed.k, 0, 0, sz, sz);
  lx.strokeStyle = '#ff3b30'; lx.lineWidth = 1; lx.beginPath(); lx.moveTo(sz/2, 0); lx.lineTo(sz/2, sz); lx.moveTo(0, sz/2); lx.lineTo(sz, sz/2); lx.stroke();
  const cr = $('edCanvas'), off = cr.offsetLeft, offT = cr.offsetTop;
  L.style.display = 'block';
  L.style.left = (off + x - sz / 2) + 'px';
  L.style.top = (offT + y - sz - 40 < 0 ? offT + y + 40 : offT + y - sz - 40) + 'px';
}
function drawEditor() {
  const c = $('edCanvas'), x = c.getContext('2d'), s = ed.scale;
  x.drawImage(ed.img, 0, 0, c.width, c.height);
  x.fillStyle = 'rgba(31,111,235,.15)'; x.strokeStyle = '#4c9aff'; x.lineWidth = 2;
  x.beginPath(); ed.quad.forEach(([a, b], k) => k ? x.lineTo(a * s, b * s) : x.moveTo(a * s, b * s)); x.closePath(); x.fill(); x.stroke();
  ed.handles.forEach((h, k) => { h.style.left = (c.offsetLeft + ed.quad[k][0] * s) + 'px'; h.style.top = (c.offsetTop + ed.quad[k][1] * s) + 'px'; });
}
const closeEditor = () => { $('editor').classList.remove('on'); release(ed.img); ed = null; };
$('edAuto').onclick = () => { const p = pages[ed.i]; ed.quad = turnQuad(p.auto, ed.rot, p.w, p.h); drawEditor(); };
$('edFull').onclick = () => { ed.quad = fullQuad({ width: ed.W, height: ed.H }); drawEditor(); };
$('edRot').onclick = () => {
  const old = ed.img;
  ed.img = turnCW(old); release(old);
  ed.quad = rotateQuadCW(ed.quad, ed.H);
  [ed.W, ed.H] = [ed.H, ed.W]; ed.rot = (ed.rot + 1) % 4;
  layoutEditor();
};
$('edCancel').onclick = closeEditor;
$('edDone').onclick = () => {
  const p = pages[ed.i];
  for (; p.rot !== ed.rot; p.rot = (p.rot + 1) % 4) { const t = p.thumb; p.thumb = turnCW(t); release(t); }
  p.quad = orderQuad(ed.quad);
  closeEditor(); renderPages();
};
window.addEventListener('resize', () => { if (ed) layoutEditor(); });

/* ---------- result: file name, Share and Download ---------- */
const kb = b => b >= 1e6 ? (b / 1048576).toFixed(2) + ' MB' : Math.round(b / 1024) + ' KB';
// out: the files of the last scan, {files:[{blob, ext}], ext, fallback (default name stem), links}
let out = null;
const currentNames = () => fileNames(cleanStem($('fileName').value, out.ext) || out.fallback, out.ext, out.files.length);
const asFiles = names => out.files.map((f, i) => new File([f.blob], names[i], { type:f.blob.type }));
function nameLinks() {
  currentNames().forEach((name, i) => { const a = out.links[i]; a.download = name; a.textContent = `Download ${name}`; });
}
$('fileName').addEventListener('input', () => { if (out) nameLinks(); });
// show the name that will be used once the user leaves the field
$('fileName').addEventListener('change', () => { if (out) $('fileName').value = cleanStem($('fileName').value, out.ext) || out.fallback; });
// Web Share with files: Chrome Android 76, Safari 14, Edge 81 / Chrome 89 desktop (Windows,
// ChromeOS). canShare says whether this browser will share these files.
const canShareFiles = files => { try { return !!(navigator.canShare && navigator.share && navigator.canShare({ files })); } catch { return false; } };
function shareFiles() {
  const msg = $('shareMsg'); msg.hidden = true;
  const fail = e => {
    if (e && e.name === 'AbortError') return; // the share sheet was closed
    msg.textContent = 'Sharing did not work' + (e && e.message ? ` (${e.message})` : '') + '. Use Download instead.'; msg.hidden = false;
  };
  // called straight from the click: share() needs the user's tap
  try { navigator.share({ files: asFiles(currentNames()) }).catch(fail); } catch (e) { fail(e); }
}

function showResult(res, preset) {
  lastUrls.forEach(u => URL.revokeObjectURL(u)); lastUrls = [];
  $('result').hidden = false;
  const fits = res.files.every(f => f.blob.size <= res.maxB && f.blob.size >= res.minB);
  const sizes = res.files.map(f => kb(f.blob.size)).join(', ');
  const shapes = [...new Set(res.sheets.map(sh => sh.W > sh.H ? 'landscape' : 'portrait'))].join(' + ');
  const detail = `A4 ${shapes} (${shapes === 'landscape' ? '297 × 210' : '210 × 297'} mm), ${res.dpi} DPI` + (res.q != null ? `, JPEG quality ${Math.round(res.q * 100)}%` : ', 1-bit lossless') + (res.padded ? ', padded to the minimum size' : '');
  $('resInfo').innerHTML = `<div class="stat ${fits ? 'ok' : 'bad'}">${res.fmt.toUpperCase()} · ${sizes} ${fits ? '✓ fits' : '✗ could not fit the limit, try Black &amp; white or fewer pages'}</div><div class="muted">${detail}</div>`;

  // name: <preset>-<YYYY-MM-DD>[-n].<ext>, editable until the file is saved or shared
  const n = res.files.length, ext = res.files[0].ext;
  out = { files: res.files, ext, fallback: defaultStem(preset) };
  $('nameBox').hidden = false; $('shareMsg').hidden = true;
  $('fileName').value = out.fallback;
  $('fileExt').textContent = n > 1 ? `-1.${ext} … -${n}.${ext}` : `.${ext}`;

  // Share comes first when the browser can share these files; Download is always there
  const box = $('resFiles'); box.innerHTML = '';
  const share = canShareFiles(asFiles(currentNames()));
  if (share) {
    const b = document.createElement('button'); b.type = 'button'; b.id = 'share'; b.className = 'primary';
    b.textContent = n > 1 ? `Share ${n} files` : 'Share';
    b.onclick = shareFiles; box.appendChild(b);
  }
  out.links = res.files.map(f => {
    const u = URL.createObjectURL(f.blob); lastUrls.push(u);
    const a = document.createElement('a'); a.href = u; a.className = share ? 'btn' : 'btn primary'; box.appendChild(a);
    return a;
  });
  nameLinks();
  // previews, made by the worker from the encoded output
  const pv = $('resPreview'); pv.innerHTML = '';
  for (const b of res.previews) {
    const u = URL.createObjectURL(b); lastUrls.push(u);
    const im = document.createElement('img'); im.src = u; im.alt = 'Scan preview'; pv.appendChild(im);
  }
  $('result').scrollIntoView({ behavior:'smooth' });
}

$('go').onclick = async () => {
  if (!pages.length) return;
  busy(true, 'Starting…', true);
  try {
    const preset = PRESETS.find(p => p.id === $('preset').value);
    const { minB, maxB } = byteLimits(preset, { min: $('cMin').value, max: $('cMax').value });
    const res = await call('scan', {
      pages: pages.map(({ file, w, h, rot, quad }) => ({ file, w, h, rot, quad })),
      fit: radio('fit'), orient: radio('orient'), look: radio('look'), fmt: radio('fmt'),
      minB, maxB, startDpi: preset.dpi || 200, presetQ: preset.q,
    }, text => busy(true, text, true));
    showResult(res, preset);
  }
  catch (e) { if (!(e instanceof Cancelled)) { console.error(e); alertMsg('Something went wrong: ' + e.message); } }
  stopWorker();
  busy(false);
};

// The worker needs OffscreenCanvas with a 2D context (Chrome 69, Safari 16.4) and module
// workers (Chrome 80, Safari 15).
if (!('OffscreenCanvas' in window) || !('Worker' in window)) {
  note('This browser is too old for the scanner. It needs Chrome or Edge 80 or later, or Safari 16.4 or later.');
  $('file').disabled = true; $('camBtn').disabled = true;
}

/* ---------- settings UI ---------- */
PRESETS.forEach(p => { const o = document.createElement('option'); o.value = p.id; o.textContent = p.label; $('preset').appendChild(o); });
$('preset').value = 'aadhaar';
function onPreset() {
  const p = PRESETS.find(x => x.id === $('preset').value);
  $('presetHint').textContent = p.hint || '';
  showSource(p);
  $('customBox').hidden = p.id !== 'custom';
  if (p.fmt) document.querySelector(`input[name=fmt][value=${p.fmt}]`).checked = true;
}
// The source is a link the user may open; the app never fetches it.
function showSource(p) {
  const box = $('presetSource'); box.textContent = '';
  if (!p.source) { box.textContent = 'A general size, not a portal\'s own rule: check what your portal asks for.'; return; }
  const a = document.createElement('a'); a.href = p.source.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = p.source.name;
  box.append('Source: ', a, ` (${new URL(p.source.url).hostname}), checked ${p.checked}. Portals change their limits, so check the current notice before you upload.`);
}
$('preset').onchange = onPreset; onPreset();
const fitHints = { fill:'Stretches each photo to a full A4 page. Best for A4 papers and certificates.',
  keep:'Keeps the document\'s own proportions, centred on A4 with a margin.',
  card:'Prints cards at real ID-card size, two per page (e.g. Aadhaar front and back on one sheet).' };
document.querySelectorAll('input[name=fit]').forEach(r => r.onchange = () => { $('fitHint').textContent = fitHints[radio('fit')]; $('orientBox').style.display = radio('fit') === 'card' ? 'none' : ''; });
$('fitHint').textContent = fitHints.fill;

/* ---------- launch shortcuts: ?preset=<id>&fit=<fill|keep|card> ---------- */
{
  const qp = new URLSearchParams(location.search);
  if (PRESETS.some(p => p.id === qp.get('preset'))) { $('preset').value = qp.get('preset'); onPreset(); }
  const f = qp.get('fit');
  if (['fill', 'keep', 'card'].includes(f)) { const r = document.querySelector(`input[name=fit][value=${f}]`); r.checked = true; r.dispatchEvent(new Event('change')); }
}

/* ---------- offline app: service worker and update prompt ---------- */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(reg => {
    const offer = w => { $('update').hidden = false; $('updateBtn').onclick = () => w.postMessage('skip-waiting'); };
    // A new version offers itself once installed. It is an update only if a version was
    // already active when it appeared: on the first install there is none. (Checking for a
    // controller instead races with clients.claim(), which in WebKit can run before the
    // 'installed' event reaches this page.)
    const track = w => { if (!w) return; const update = !!reg.active; w.addEventListener('statechange', () => { if (w.state === 'installed' && update) offer(w); }); };
    if (reg.waiting && reg.active) offer(reg.waiting); // installed on an earlier visit
    track(reg.installing); // already installing when this page registered
    reg.addEventListener('updatefound', () => track(reg.installing));
    // a home-screen app is often resumed rather than reloaded: look for a new version then too
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(e => console.warn('service worker not registered:', e));
  // reload only when a new version takes over, not on the very first install
  const hadController = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}

/* ---------- iOS: a one-time "Share, then Add to Home Screen" hint ---------- */
// iOS has no install prompt. navigator.standalone exists only in Apple's browsers and is true in
// the home-screen app; touch points tell an iPhone or iPad from a Mac. localStorage keeps only
// the fact that the hint was dismissed, never anything about documents.
{
  const KEY = 'scan-a4-ios-hint-dismissed';
  let dismissed = false;
  try { dismissed = localStorage.getItem(KEY) === '1'; } catch { /* storage blocked: show it, remember nothing */ }
  const appleTouch = 'standalone' in navigator && navigator.maxTouchPoints > 1;
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (appleTouch && !installed && !dismissed) {
    $('iosHint').hidden = false;
    $('iosHintOk').onclick = () => {
      $('iosHint').hidden = true;
      try { localStorage.setItem(KEY, '1'); } catch { /* storage blocked */ }
    };
  }
}
