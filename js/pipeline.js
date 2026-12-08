// Decode, warp and enhance. Runs on the main thread for now; M2 moves this work into
// pipeline.worker.js.
import { dist, homography, px } from './geometry.js';

const MAX_SRC = 3200; // longest side kept from each photo

/** Yields to the event loop so the page can repaint. */
export const tick = () => new Promise(r => setTimeout(r, 0));

/** Decodes a photo (EXIF orientation applied) into a canvas no larger than MAX_SRC. */
export async function loadImage(file) {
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

/** A copy of the canvas turned a quarter clockwise. */
export function rotateCanvas(src) {
  const c = document.createElement('canvas'); c.width = src.height; c.height = src.width;
  const x = c.getContext('2d'); x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(src, 0, 0); return c;
}

/* ---------- perspective warp ---------- */
/** Warps page.quad of page.src onto a w × h ImageData (bilinear). */
export function warp(page, w, h) {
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
/** Applies the look (bw | grey | colour) to img in place and returns it. */
export function enhance(img, look) {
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
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { let m = 0, c = 0;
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

/** Renders every item of every sheet at a DPI. Returns the sheets with a canvas per item. */
export async function renderAt(sheets, dpi, look) {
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
