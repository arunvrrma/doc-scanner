// UI state and wiring: the page list, corner editor, settings, result and service worker.
import { PRESETS } from './presets.js';
import { orderQuad, rotateQuadCW } from './geometry.js';
import { detectQuad } from './detect.js';
import { loadImage, rotateCanvas, tick } from './pipeline.js';
import { makeScan } from './size.js';

/* ---------- state ---------- */
const pages = [];   // {src: canvas, quad:[[x,y]x4] (tl,tr,br,bl), name}
let lastUrls = [];

const $ = id => document.getElementById(id);
const radio = name => document.querySelector(`input[name=${name}]:checked`).value;
const busy = (on, text='Working…') => { $('busy').textContent = text; $('busy').classList.toggle('on', on); };

/* ---------- loading photos ---------- */
$('file').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  busy(true, 'Reading photos…'); await tick();
  try {
    for (const f of files) {
      const src = await loadImage(f);
      pages.push({ src, quad: detectQuad(src), name: f.name });
    }
  } catch (err) { alertMsg('Could not read one of the photos: ' + err.message); }
  busy(false); renderPages();
});

function alertMsg(m) { $('result').hidden = false; $('resInfo').textContent = ''; const sp = document.createElement('span'); sp.className = 'bad'; sp.textContent = m; $('resInfo').appendChild(sp); $('resFiles').innerHTML = ''; $('resPreview').innerHTML = ''; }

/* ---------- page list ---------- */
function renderPages() {
  const box = $('pages'); box.innerHTML = '';
  pages.forEach((p, i) => {
    const d = document.createElement('div'); d.className = 'page';
    const c = document.createElement('canvas');
    const s = 300 / Math.max(p.src.width, p.src.height);
    c.width = Math.round(p.src.width * s); c.height = Math.round(p.src.height * s);
    const x = c.getContext('2d'); x.drawImage(p.src, 0, 0, c.width, c.height);
    x.strokeStyle = '#1f6feb'; x.lineWidth = 3; x.beginPath();
    p.quad.forEach(([qx, qy], k) => k ? x.lineTo(qx * s, qy * s) : x.moveTo(qx * s, qy * s)); x.closePath(); x.stroke();
    d.appendChild(c);
    const lbl = document.createElement('div'); lbl.className = 'muted'; lbl.textContent = 'Page ' + (i + 1); d.appendChild(lbl);
    const r = document.createElement('div'); r.className = 'row';
    const mk = (t, fn, title) => { const b = document.createElement('button'); b.textContent = t; b.title = title || t; b.onclick = fn; r.appendChild(b); };
    mk('Corners', () => openEditor(i), 'Adjust corners');
    if (i > 0) mk('↑', () => { [pages[i - 1], pages[i]] = [pages[i], pages[i - 1]]; renderPages(); }, 'Move up');
    mk('✕', () => { pages.splice(i, 1); renderPages(); }, 'Remove');
    d.appendChild(r); box.appendChild(d);
  });
  $('go').disabled = !pages.length;
}

/* ---------- corner editor ---------- */
let ed = null;
function openEditor(i) {
  const p = pages[i];
  ed = { i, quad: p.quad.map(v => v.slice()), src: p.src };
  $('editor').classList.add('on');
  layoutEditor();
}
function layoutEditor() {
  const wrap = $('edWrap'), c = $('edCanvas'), src = ed.src;
  wrap.querySelectorAll('.handle').forEach(h => h.remove());
  const W = wrap.clientWidth - 40, H = wrap.clientHeight - 40;
  const s = Math.min(W / src.width, H / src.height);
  c.width = Math.round(src.width * s); c.height = Math.round(src.height * s);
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
  const regionSrc = sz / (z * ed.scale); // source pixels shown in the loupe
  lx.fillStyle = '#000'; lx.fillRect(0, 0, sz, sz);
  lx.drawImage(ed.src, sx - regionSrc / 2, sy - regionSrc / 2, regionSrc, regionSrc, 0, 0, sz, sz);
  lx.strokeStyle = '#ff3b30'; lx.lineWidth = 1; lx.beginPath(); lx.moveTo(sz/2, 0); lx.lineTo(sz/2, sz); lx.moveTo(0, sz/2); lx.lineTo(sz, sz/2); lx.stroke();
  const cr = $('edCanvas'), off = cr.offsetLeft, offT = cr.offsetTop;
  L.style.display = 'block';
  L.style.left = (off + x - sz / 2) + 'px';
  L.style.top = (offT + y - sz - 40 < 0 ? offT + y + 40 : offT + y - sz - 40) + 'px';
}
function drawEditor() {
  const c = $('edCanvas'), x = c.getContext('2d'), s = ed.scale;
  x.drawImage(ed.src, 0, 0, c.width, c.height);
  x.fillStyle = 'rgba(31,111,235,.15)'; x.strokeStyle = '#4c9aff'; x.lineWidth = 2;
  x.beginPath(); ed.quad.forEach(([a, b], k) => k ? x.lineTo(a * s, b * s) : x.moveTo(a * s, b * s)); x.closePath(); x.fill(); x.stroke();
  ed.handles.forEach((h, k) => { h.style.left = (c.offsetLeft + ed.quad[k][0] * s) + 'px'; h.style.top = (c.offsetTop + ed.quad[k][1] * s) + 'px'; });
}
$('edAuto').onclick = () => { ed.quad = detectQuad(ed.src); drawEditor(); };
$('edFull').onclick = () => { const W = ed.src.width, H = ed.src.height; ed.quad = [[0,0],[W,0],[W,H],[0,H]]; drawEditor(); };
$('edRot').onclick = () => {
  const H = ed.src.height;
  ed.src = rotateCanvas(ed.src);
  ed.quad = rotateQuadCW(ed.quad, H);
  layoutEditor();
};
$('edCancel').onclick = () => { $('editor').classList.remove('on'); ed = null; };
$('edDone').onclick = () => { const p = pages[ed.i]; p.src = ed.src; p.quad = orderQuad(ed.quad); $('editor').classList.remove('on'); ed = null; renderPages(); };
window.addEventListener('resize', () => { if (ed) layoutEditor(); });

/* ---------- result ---------- */
const kb = b => b >= 1e6 ? (b / 1048576).toFixed(2) + ' MB' : Math.round(b / 1024) + ' KB';
function showResult(res) {
  lastUrls.forEach(u => URL.revokeObjectURL(u)); lastUrls = [];
  $('result').hidden = false;
  const fits = res.files.every(f => f.blob.size <= res.maxB && f.blob.size >= res.minB);
  const sizes = res.files.map(f => kb(f.blob.size)).join(', ');
  const shapes = [...new Set(res.r.map(sh => sh.W > sh.H ? 'landscape' : 'portrait'))].join(' + ');
  const detail = `A4 ${shapes} (${shapes === 'landscape' ? '297 × 210' : '210 × 297'} mm), ${res.dpi} DPI` + (res.q != null ? `, JPEG quality ${Math.round(res.q * 100)}%` : ', 1-bit lossless') + (res.padded ? ', padded to the minimum size' : '');
  $('resInfo').innerHTML = `<div class="stat ${fits ? 'ok' : 'bad'}">${res.fmt.toUpperCase()} · ${sizes} ${fits ? '✓ fits' : '✗ could not fit the limit, try Black &amp; white or fewer pages'}</div><div class="muted">${detail}</div>`;
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const box = $('resFiles'); box.innerHTML = '';
  res.files.forEach((f, i) => {
    const name = `scan-${stamp}${res.files.length > 1 ? '-' + (i + 1) : ''}.${f.ext}`;
    const u = URL.createObjectURL(f.blob); lastUrls.push(u);
    const a = document.createElement('a'); a.href = u; a.download = name; a.className = 'btn primary'; a.textContent = `Download ${name}`; box.appendChild(a);
    if (navigator.canShare && navigator.canShare({ files:[new File([f.blob], name, { type:f.blob.type })] })) {
      const s = document.createElement('button'); s.textContent = 'Share / Save';
      s.onclick = () => navigator.share({ files:[new File([f.blob], name, { type:f.blob.type })] }).catch(() => {});
      box.appendChild(s);
    }
  });
  // previews
  const pv = $('resPreview'); pv.innerHTML = '';
  for (const sh of res.r) {
    const W = 520, s = W / sh.W, c = document.createElement('canvas'); c.width = W; c.height = Math.round(sh.H * s);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high';
    for (const it of sh.items) x.drawImage(it.canvas, it.x * s, it.y * s, it.w * s, it.h * s);
    const im = document.createElement('img'); im.src = c.toDataURL('image/jpeg', 0.85); im.alt = 'Scan preview'; pv.appendChild(im);
  }
  $('result').scrollIntoView({ behavior:'smooth' });
}

$('go').onclick = async () => {
  if (!pages.length) return;
  busy(true); await tick();
  try {
    const opts = {
      preset: PRESETS.find(p => p.id === $('preset').value),
      custom: { min: $('cMin').value, max: $('cMax').value },
      look: radio('look'), fit: radio('fit'), orient: radio('orient'), fmt: radio('fmt'),
    };
    showResult(await makeScan(pages, opts, text => busy(true, text)));
  }
  catch (e) { console.error(e); alertMsg('Something went wrong: ' + e.message); }
  busy(false);
};

/* ---------- settings UI ---------- */
PRESETS.forEach(p => { const o = document.createElement('option'); o.value = p.id; o.textContent = p.label; $('preset').appendChild(o); });
$('preset').value = 'aadhaar';
function onPreset() {
  const p = PRESETS.find(x => x.id === $('preset').value);
  $('presetHint').textContent = p.hint || '';
  $('customBox').hidden = p.id !== 'custom';
  if (p.fmt) document.querySelector(`input[name=fmt][value=${p.fmt}]`).checked = true;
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
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
  });
  // reload only when a new version takes over, not on the very first install
  const hadController = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}
