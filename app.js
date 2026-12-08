'use strict';
/* ---------- constants ---------- */
const A4W = 210, A4H = 297, MM_PT = 72 / 25.4;
const CARD_W = 85.6, CARD_H = 53.98;
const DPIS = [300, 250, 200, 150, 120, 100, 85, 72];
const MAX_SRC = 3200;           // longest side kept from each photo
const Q_HI = 0.92, Q_LO = 0.30, Q_OK = 0.5; // prefer more DPI over higher JPEG quality: sharper text

const PRESETS = [
  { id:'aadhaar',  label:'Aadhaar update (under 2 MB)', max:2000, dpi:300,
    hint:'myAadhaar document update accepts JPEG, PNG or PDF under 2 MB.' },
  { id:'passport', label:'Passport Seva (PDF, under 1 MB)', max:1000, dpi:200, fmt:'pdf',
    hint:'Passport portal takes PDF only, and all your documents together must stay under 1 MB. Uploading several? Pick "Under 300 KB" or smaller.' },
  { id:'nta',      label:'NTA exams, NEET/JEE certificate (PDF, 50–300 KB)', min:50, max:300, dpi:200, fmt:'pdf',
    hint:'NTA certificates must be a PDF between 50 and 300 KB. Small files are padded up to the minimum.' },
  { id:'k500',     label:'Under 500 KB', max:500, dpi:200 },
  { id:'k300',     label:'Under 300 KB', max:300, dpi:200 },
  { id:'k200',     label:'Under 200 KB', max:200, dpi:150 },
  { id:'k100',     label:'Under 100 KB', max:100, dpi:150 },
  { id:'k50',      label:'Under 50 KB',  max:50,  dpi:120 },
  { id:'best',     label:'Best quality (300 DPI, no size limit)', dpi:300, q:0.92 },
  { id:'custom',   label:'Custom size range…', dpi:200 },
];

/* ---------- state ---------- */
const pages = [];   // {src: canvas, quad:[[x,y]x4] (tl,tr,br,bl), name}
let lastUrls = [];

const $ = id => document.getElementById(id);
const radio = name => document.querySelector(`input[name=${name}]:checked`).value;
const tick = () => new Promise(r => setTimeout(r, 0));
const busy = (on, text='Working…') => { $('busy').textContent = text; $('busy').classList.toggle('on', on); };

/* ---------- loading photos ---------- */
async function loadImage(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation:'from-image' }); }
  catch (e) {
    bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); });
  }
  const w0 = bmp.width, h0 = bmp.height, s = Math.min(1, MAX_SRC / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.round(w0 * s); c.height = Math.round(h0 * s);
  const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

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

/* ---------- automatic corner detection ---------- */
function detectQuad(src) {
  const S = 400, s = Math.min(1, S / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * s)), h = Math.max(1, Math.round(src.height * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently:true }); x.drawImage(src, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, n = w * h;
  const g = new Uint8Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) { const v = (d[i*4] * 77 + d[i*4+1] * 150 + d[i*4+2] * 29) >> 8; g[i] = v; hist[v]++; }
  // Otsu threshold
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue; const wF = n - wB; if (!wF) break;
    sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; th = t; }
  }
  // largest bright connected component
  const lab = new Int32Array(n).fill(-1), stack = new Int32Array(n);
  let bestSize = 0, bestId = -1, id = 0;
  for (let i = 0; i < n; i++) {
    if (g[i] <= th || lab[i] !== -1) continue;
    let sp = 0, size = 0; stack[sp++] = i; lab[i] = id;
    while (sp) {
      const p = stack[--sp]; size++;
      const px = p % w, py = (p / w) | 0;
      if (px > 0     && lab[p-1] === -1 && g[p-1] > th) { lab[p-1] = id; stack[sp++] = p-1; }
      if (px < w - 1 && lab[p+1] === -1 && g[p+1] > th) { lab[p+1] = id; stack[sp++] = p+1; }
      if (py > 0     && lab[p-w] === -1 && g[p-w] > th) { lab[p-w] = id; stack[sp++] = p-w; }
      if (py < h - 1 && lab[p+w] === -1 && g[p+w] > th) { lab[p+w] = id; stack[sp++] = p+w; }
    }
    if (size > bestSize) { bestSize = size; bestId = id; }
    id++;
  }
  const frac = bestSize / n;
  if (bestId < 0 || frac < 0.08 || frac > 0.97) return fullQuad(src);
  let tl = [0,0], tr = [0,0], br = [0,0], bl = [0,0], mS = Infinity, MS = -Infinity, mD = Infinity, MD = -Infinity;
  for (let i = 0; i < n; i++) {
    if (lab[i] !== bestId) continue;
    const px = i % w, py = (i / w) | 0, s1 = px + py, d1 = px - py;
    if (s1 < mS) { mS = s1; tl = [px, py]; }
    if (s1 > MS) { MS = s1; br = [px, py]; }
    if (d1 > MD) { MD = d1; tr = [px, py]; }
    if (d1 < mD) { mD = d1; bl = [px, py]; }
  }
  const q = [tl, tr, br, bl].map(([a, b]) => [(a + 0.5) / s, (b + 0.5) / s]);
  // reject degenerate shapes
  const area = Math.abs(polyArea(q)) / (src.width * src.height);
  if (area < 0.06) return fullQuad(src);
  return q;
}
function fullQuad(src) { const m = 0.02, W = src.width, H = src.height; return [[W*m, H*m], [W*(1-m), H*m], [W*(1-m), H*(1-m)], [W*m, H*(1-m)]]; }
function polyArea(q) { let a = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i+1)%4]; a += x1*y2 - x2*y1; } return a / 2; }
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function quadAspect(q) { // width / height of the document
  const w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2, h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  return w / Math.max(1, h);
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
function rotateCanvas(src) {
  const c = document.createElement('canvas'); c.width = src.height; c.height = src.width;
  const x = c.getContext('2d'); x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(src, 0, 0); return c;
}
$('edAuto').onclick = () => { ed.quad = detectQuad(ed.src); drawEditor(); };
$('edFull').onclick = () => { const W = ed.src.width, H = ed.src.height; ed.quad = [[0,0],[W,0],[W,H],[0,H]]; drawEditor(); };
$('edRot').onclick = () => {
  const H = ed.src.height; // rotate clockwise: (x,y) -> (H - y, x)
  ed.src = rotateCanvas(ed.src);
  ed.quad = ed.quad.map(([x, y]) => [H - y, x]);
  ed.quad = [ed.quad[3], ed.quad[0], ed.quad[1], ed.quad[2]]; // keep tl,tr,br,bl order
  layoutEditor();
};
$('edCancel').onclick = () => { $('editor').classList.remove('on'); ed = null; };
$('edDone').onclick = () => { const p = pages[ed.i]; p.src = ed.src; p.quad = orderQuad(ed.quad); $('editor').classList.remove('on'); ed = null; renderPages(); };
window.addEventListener('resize', () => { if (ed) layoutEditor(); });
function orderQuad(q) { // sort into tl,tr,br,bl in case handles were crossed
  const s = q.map(p => p[0] + p[1]), d = q.map(p => p[0] - p[1]);
  const idx = f => q[f];
  const tl = idx(s.indexOf(Math.min(...s))), br = idx(s.indexOf(Math.max(...s)));
  const tr = idx(d.indexOf(Math.max(...d))), bl = idx(d.indexOf(Math.min(...d)));
  const set = new Set([tl, tr, br, bl]); return set.size === 4 ? [tl, tr, br, bl] : q;
}

/* ---------- perspective warp ---------- */
function solve(A, b) { // Gaussian elimination, n x n
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let m = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r;
    [A[i], A[m]] = [A[m], A[i]]; [b[i], b[m]] = [b[m], b[i]];
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
  return x;
}
function homography(quad, w, h) { // maps output (u,v) -> source (X,Y)
  const dst = [[0,0],[w,0],[w,h],[0,h]], A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = dst[i], [X, Y] = quad[i];
    A.push([x, y, 1, 0, 0, 0, -x*X, -y*X]); b.push(X);
    A.push([0, 0, 0, x, y, 1, -x*Y, -y*Y]); b.push(Y);
  }
  return solve(A, b).concat(1);
}
function warp(page, w, h) {
  let src = page.src, quad = page.quad;
  // pre-shrink the photo when the output is much smaller, to avoid aliasing
  const qw = Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2])), qh = Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]));
  const r = Math.max(w / qw, h / qh);
  if (r < 0.6) {
    const f = Math.min(1, r * 1.3);
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(src.width * f)); c.height = Math.max(1, Math.round(src.height * f));
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height);
    src = c; quad = quad.map(([a, b]) => [a * f, b * f]);
  }
  const sw = src.width, sh = src.height;
  const sd = src.getContext('2d', { willReadFrequently:true }).getImageData(0, 0, sw, sh).data;
  const H = homography(quad, w, h);
  const out = new ImageData(w, h), od = out.data;
  for (let y = 0; y < h; y++) {
    const v = y + 0.5;
    for (let x = 0; x < w; x++) {
      const u = x + 0.5, den = H[6]*u + H[7]*v + 1;
      let X = (H[0]*u + H[1]*v + H[2]) / den - 0.5, Y = (H[3]*u + H[4]*v + H[5]) / den - 0.5;
      if (X < 0) X = 0; else if (X > sw - 1.001) X = sw - 1.001;
      if (Y < 0) Y = 0; else if (Y > sh - 1.001) Y = sh - 1.001;
      const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4, o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const a = sd[i00+c] + (sd[i10+c] - sd[i00+c]) * fx, b2 = sd[i01+c] + (sd[i11+c] - sd[i01+c]) * fx;
        od[o+c] = a + (b2 - a) * fy;
      }
      od[o+3] = 255;
    }
  }
  return out;
}

/* ---------- scan look: shadow removal + levels / threshold ---------- */
function enhance(img, look) {
  const { width:w, height:h, data:d } = img, n = w * h;
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) g[i] = d[i*4] * 0.299 + d[i*4+1] * 0.587 + d[i*4+2] * 0.114;
  // background (paper brightness) map: per-block 90th percentile, dilated and smoothed
  const bs = Math.max(8, Math.round(Math.max(w, h) / 40));
  const bw = Math.ceil(w / bs), bh = Math.ceil(h / bs);
  let bg = new Float32Array(bw * bh);
  const hist = new Uint32Array(256);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    hist.fill(0); let cnt = 0;
    const x1 = Math.min(w, (bx + 1) * bs), y1 = Math.min(h, (by + 1) * bs);
    for (let y = by * bs; y < y1; y += 2) for (let x = bx * bs; x < x1; x += 2) { hist[g[y*w+x] | 0]++; cnt++; }
    let acc = 0, t = cnt * 0.9, v = 255; for (let k = 0; k < 256; k++) { acc += hist[k]; if (acc >= t) { v = k; break; } }
    bg[by*bw+bx] = v;
  }
  const filt = (src, op) => { const o = new Float32Array(src.length);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { let m = op === 'max' ? 0 : 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy < 0 || xx < 0 || yy >= bh || xx >= bw) continue; const v = src[yy*bw+xx]; if (op === 'max') m = Math.max(m, v); else { m += v; c++; } }
      o[y*bw+x] = op === 'max' ? m : m / c; } return o; };
  for (let k = 0; k < 5; k++) bg = filt(bg, 'max'); // fills over photos/stamps, keeps smooth shadows
   bg = filt(filt(filt(bg, 'avg'), 'avg'), 'avg');
  const bgAt = (x, y) => {
    let fx = x / bs - 0.5, fy = y / bs - 0.5; if (fx < 0) fx = 0; if (fy < 0) fy = 0; if (fx > bw - 1) fx = bw - 1; if (fy > bh - 1) fy = bh - 1;
    const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(bw - 1, x0 + 1), y1 = Math.min(bh - 1, y0 + 1), ax = fx - x0, ay = fy - y0;
    const a = bg[y0*bw+x0] + (bg[y0*bw+x1] - bg[y0*bw+x0]) * ax, b = bg[y1*bw+x0] + (bg[y1*bw+x1] - bg[y1*bw+x0]) * ax;
    return Math.max(60, a + (b - a) * ay);
  };
  const lv = (v, lo, hi, gam) => { let t = (v - lo) / (hi - lo); t = t < 0 ? 0 : t > 1 ? 1 : t; return 255 * Math.pow(t, gam); };
  if (look === 'colour') {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = 255 / bgAt(x, y), o = (y*w+x) * 4;
      for (let c = 0; c < 3; c++) d[o+c] = lv(d[o+c] * k, 25, 242, 1.1);
    }
    return img;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y*w+x; g[i] = Math.min(255, g[i] * 255 / bgAt(x, y)); }
  if (look === 'grey') {
    for (let i = 0; i < n; i++) { const v = lv(g[i], 45, 238, 1.2); d[i*4] = d[i*4+1] = d[i*4+2] = v; }
    return img;
  }
  // black & white: adaptive threshold on the shading-corrected image (integral image)
  const ii = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y*w+x]; ii[(y+1)*(w+1)+x+1] = ii[y*(w+1)+x+1] + row; } }
  const r = Math.max(4, Math.round(Math.max(w, h) / 70));
  for (let y = 0; y < h; y++) {
    const ya = Math.max(0, y - r), yb = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const xa = Math.max(0, x - r), xb = Math.min(w, x + r + 1);
      const sum = ii[yb*(w+1)+xb] - ii[ya*(w+1)+xb] - ii[yb*(w+1)+xa] + ii[ya*(w+1)+xa];
      const mean = sum / ((yb - ya) * (xb - xa)), v = g[y*w+x];
      const black = v < 110 || (v < mean * 0.86 && v < 215);
      const o = (y*w+x) * 4; d[o] = d[o+1] = d[o+2] = black ? 0 : 255;
    }
  }
  return img;
}

/* ---------- layout on A4 sheets (mm, origin top-left) ---------- */
function layoutSheets(fit) {
  const sheets = [];
  if (fit === 'card') {
    for (let i = 0; i < pages.length; i += 2) {
      const items = []; let y = 25;
      for (const p of pages.slice(i, i + 2)) {
        const a = quadAspect(p.quad), land = a >= 1;
        const w = land ? CARD_W : CARD_W * a, h = land ? CARD_W / a : CARD_W;
        items.push({ page:p, x:(A4W - w) / 2, y, w, h }); y += h + 20;
      }
      sheets.push({ W:A4W, H:A4H, items });
    }
    return sheets;
  }
  for (const p of pages) {
    let a = quadAspect(p.quad), pg = p;
    const o = radio('orient'), land = o === 'land' || (o === 'auto' && a > 1.05);
    if (o !== 'auto' && land !== (a > 1)) { // turn sideways content a quarter turn instead of squashing it
      const q = p.quad; pg = { ...p, quad:[q[3], q[0], q[1], q[2]] }; a = 1 / a;
    }
    const W = land ? A4H : A4W, H = land ? A4W : A4H;
    if (fit === 'fill') { sheets.push({ W, H, items:[{ page:pg, x:0, y:0, w:W, h:H }] }); continue; }
    const m = 10, bw = W - 2*m, bh = H - 2*m;
    let w = bw, h = bw / a; if (h > bh) { h = bh; w = bh * a; }
    sheets.push({ W, H, items:[{ page:pg, x:(W - w) / 2, y:(H - h) / 2, w, h }] });
  }
  return sheets;
}
const px = (mm, dpi) => Math.max(1, Math.round(mm / 25.4 * dpi));

async function renderAt(sheets, dpi, look) {
  // returns sheets with rendered canvases per item
  const out = [];
  for (const sh of sheets) {
    const items = [];
    for (const it of sh.items) {
      await tick();
      const w = px(it.w, dpi), h = px(it.h, dpi);
      const img = enhance(warp(it.page, w, h), look);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').putImageData(img, 0, 0);
      items.push({ ...it, canvas:c });
    }
    out.push({ ...sh, items });
  }
  return out;
}

/* ---------- encoders ---------- */
const toBlob = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));
async function jpegBytes(c, q, dpi) {
  const b = new Uint8Array(await (await toBlob(c, q)).arrayBuffer());
  // stamp DPI into the JFIF header so portals that check it see the real value
  if (dpi && b[2] === 0xFF && b[3] === 0xE0 && b[6] === 0x4A && b[7] === 0x46 && b[8] === 0x49 && b[9] === 0x46) {
    b[13] = 1; b[14] = dpi >> 8; b[15] = dpi & 255; b[16] = dpi >> 8; b[17] = dpi & 255;
  }
  return b;
}
async function deflate(u8) {
  const s = new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function bilevelBytes(c) { // 1 bit per pixel, 1 = white
  const { width:w, height:h } = c, d = c.getContext('2d').getImageData(0, 0, w, h).data, rb = (w + 7) >> 3;
  const bits = new Uint8Array(rb * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y*w+x)*4] > 127) bits[y*rb + (x >> 3)] |= 0x80 >> (x & 7);
  return deflate(bits);
}
function buildPdf(sheets, padTo = 0) {
  const enc = new TextEncoder(), parts = [], offs = []; let pos = 0;
  const push = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); pos += b.length; };
  push(new Uint8Array([0x25,0x50,0x44,0x46,0x2D,0x31,0x2E,0x34,0x0A,0x25,0xE2,0xE3,0xCF,0xD3,0x0A])); // %PDF-1.4 + binary marker
  let next = 3; const pageIds = [];
  const plan = sheets.map(sh => { const pid = next++, cid = next++; pageIds.push(pid); return { sh, pid, cid, imgs: sh.items.map(() => next++) }; });
  const obj = (id, s) => { offs[id] = pos; push(`${id} 0 obj\n${s}\nendobj\n`); };
  const stream = (id, dict, data) => { offs[id] = pos; push(`${id} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`); push(data); push('\nendstream\nendobj\n'); };
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pageIds.map(i => i + ' 0 R').join(' ')}] /Count ${pageIds.length} >>`);
  const f = v => v.toFixed(2);
  for (const { sh, pid, cid, imgs } of plan) {
    const Wp = sh.W * MM_PT, Hp = sh.H * MM_PT;
    const xo = imgs.map((id, k) => `/Im${k} ${id} 0 R`).join(' ');
    obj(pid, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(Wp)} ${f(Hp)}] /Resources << /XObject << ${xo} >> /ProcSet [/PDF /ImageB /ImageC] >> /Contents ${cid} 0 R >>`);
    const content = sh.items.map((it, k) => `q ${f(it.w*MM_PT)} 0 0 ${f(it.h*MM_PT)} ${f(it.x*MM_PT)} ${f((sh.H - it.y - it.h)*MM_PT)} cm /Im${k} Do Q`).join('\n');
    stream(cid, '', enc.encode(content));
    sh.items.forEach((it, k) => {
      const e = it.enc;
      const dict = e.kind === 'jpeg'
        ? `/Type /XObject /Subtype /Image /Width ${e.w} /Height ${e.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`
        : `/Type /XObject /Subtype /Image /Width ${e.w} /Height ${e.h} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode`;
      stream(imgs[k], dict, e.data);
    });
  }
  const tailLen = 60 + next * 20 + 120;
  if (padTo > pos + tailLen) { // pad with PDF comment lines to reach a portal's minimum size
    let need = padTo - pos - tailLen; const line = '%' + ' '.repeat(254) + '\n';
    while (need > 0) { const l = need >= 256 ? line : '%' + ' '.repeat(Math.max(0, need - 2)) + '\n'; push(l); need -= l.length; }
  }
  const xref = pos;
  let x = `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let i = 1; i < next; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size ${next} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type:'application/pdf' });
}
function padJpeg(b, target) { // insert COM segments after SOI
  if (b.length >= target) return b;
  const segs = []; let need = target - b.length;
  while (need > 0) { const L = Math.min(65535, Math.max(3, need - 2)); const s = new Uint8Array(L + 2); s[0] = 0xFF; s[1] = 0xFE; s[2] = L >> 8; s[3] = L & 255; s.fill(0x20, 4); segs.push(s); need -= L + 2; }
  const out = new Uint8Array(b.length + segs.reduce((a, s) => a + s.length, 0));
  out.set(b.subarray(0, 2), 0); let o = 2; for (const s of segs) { out.set(s, o); o += s.length; } out.set(b.subarray(2), o);
  return out;
}

// Encode the rendered sheets as output files. Returns [{blob, name}]
async function encodeFiles(rendered, fmt, look, q, dpi, padTo) {
  if (fmt === 'pdf') {
    const useBits = look === 'bw' && 'CompressionStream' in window;
    for (const sh of rendered) for (const it of sh.items) {
      const c = it.canvas;
      it.enc = useBits ? { kind:'bits', w:c.width, h:c.height, data: await bilevelBytes(c) }
                       : { kind:'jpeg', w:c.width, h:c.height, data: await jpegBytes(c, q) };
    }
    return [{ blob: buildPdf(rendered, padTo), ext:'pdf' }];
  }
  const files = [];
  for (const sh of rendered) {
    const c = document.createElement('canvas'); c.width = px(sh.W, dpi); c.height = px(sh.H, dpi);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    for (const it of sh.items) x.drawImage(it.canvas, Math.round(it.x / 25.4 * dpi), Math.round(it.y / 25.4 * dpi));
    let b = await jpegBytes(c, q, dpi); if (padTo) b = padJpeg(b, padTo);
    files.push({ blob: new Blob([b], { type:'image/jpeg' }), ext:'jpg' });
  }
  return files;
}

/* ---------- size targeting ---------- */
async function makeScan() {
  const preset = PRESETS.find(p => p.id === $('preset').value);
  const look = radio('look'), fit = radio('fit'), fmt = radio('fmt');
  let minKB = preset.min || 0, maxKB = preset.max || 0;
  if (preset.id === 'custom') { minKB = +$('cMin').value || 0; maxKB = +$('cMax').value || 0; }
  // portals differ on 1000 vs 1024: be strict on both ends, keep a small margin
  const maxB = maxKB ? maxKB * 1000 - 1500 : Infinity, minB = minKB ? minKB * 1024 + 1500 : 0;
  const sheets = layoutSheets(fit);
  const bits = fmt === 'pdf' && look === 'bw' && 'CompressionStream' in window;
  const startDpi = preset.dpi || 200;
  const size = fs => Math.max(...fs.map(f => f.blob.size));
  let best = null; // {files, dpi, q}
  if (!isFinite(maxB)) {
    const r = await renderAt(sheets, startDpi, look);
    best = { files: await encodeFiles(r, fmt, look, preset.q || Q_HI, startDpi, 0), dpi:startDpi, q:preset.q || Q_HI, r };
  } else {
    let fallback = null;
    for (const dpi of DPIS.filter(d => d <= startDpi)) {
      busy(true, `Fitting size… trying ${dpi} DPI`);
      const r = await renderAt(sheets, dpi, look);
      if (bits) { const f = await encodeFiles(r, fmt, look, 0, dpi, 0); if (size(f) <= maxB) { best = { files:f, dpi, q:null, r }; break; } fallback = { files:f, dpi, q:null, r }; continue; }
      const hi = await encodeFiles(r, fmt, look, Q_HI, dpi, 0);
      if (size(hi) <= maxB) { best = { files:hi, dpi, q:Q_HI, r }; break; }
      const lo = await encodeFiles(r, fmt, look, Q_LO, dpi, 0);
      if (size(lo) > maxB) { fallback = { files:lo, dpi, q:Q_LO, r }; continue; }
      let a = Q_LO, b = Q_HI, got = { files:lo, dpi, q:Q_LO, r };
      for (let k = 0; k < 6; k++) { const m = (a + b) / 2, f = await encodeFiles(r, fmt, look, m, dpi, 0); if (size(f) <= maxB) { a = m; got = { files:f, dpi, q:m, r }; } else b = m; }
      if (got.q >= Q_OK) { best = got; break; }
      if (!fallback || !fallback.ok) fallback = { ...got, ok:true };
    }
    if (!best) best = fallback;
  }
  // too small for a minimum? try more detail first, then pad
  if (minB && size(best.files) < minB) {
    for (const dpi of DPIS.filter(d => d > best.dpi).reverse()) {
      if (size(best.files) >= minB) break;
      const r = await renderAt(sheets, dpi, look);
      const f = await encodeFiles(r, fmt, look, Q_HI, dpi, 0);
      if (size(f) <= maxB) best = { files:f, dpi, q: bits ? null : Q_HI, r }; else break;
    }
    if (size(best.files) < minB) { best.files = await encodeFiles(best.r, fmt, look, best.q ?? Q_HI, best.dpi, minB); best.padded = true; }
  }
  best.minB = minB; best.maxB = maxB; best.fmt = fmt; best.look = look;
  return best;
}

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
  try { showResult(await makeScan()); }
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
