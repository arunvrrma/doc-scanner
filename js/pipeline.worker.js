// The image pipeline, in a module worker: decode, warp, enhance and encode one page at a
// time, so only one page's pixels are in memory at once. Pages arrive as the original photo
// (a Blob) plus its corners and rotation; nothing full-size is kept between steps.
//
// Messages in: {id, op, ...args}. Out: {id, progress:text} while working, then
// {id, value} or {id, error}. Ops:
//   load {file}                 -> {w, h, quad, confident, thumb: ImageBitmap}
//   view {file, rot, max}       -> ImageBitmap of the turned photo, longest side <= max
//   scan {pages, fit, orient, look, fmt, minB, maxB, startDpi, presetQ} -> see size.js
import { dist, homography, isConvex, layoutSheets, px, unturnQuad } from './geometry.js';
import { detectDocument } from './edges.js';
import { free } from './encode.js';
import { makeScan } from './size.js';

const MAX_SRC = 3200; // longest side kept from each photo
const THUMB = 300;    // longest side of the page-list thumbnail

/** Decodes a photo (EXIF orientation applied) into a canvas no larger than MAX_SRC. */
async function decode(file) {
  const bmp = await createImageBitmap(file, { imageOrientation:'from-image' });
  const s = Math.min(1, MAX_SRC / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.round(bmp.width * s), Math.round(bmp.height * s));
  const ctx = c.getContext('2d', { willReadFrequently:true }); ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}

/** src drawn at w × h (turned rot quarter turns clockwise first) as an ImageBitmap. */
function scaled(src, w, h, rot = 0) {
  const c = new OffscreenCanvas(rot % 2 ? h : w, rot % 2 ? w : h), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.translate(c.width / 2, c.height / 2); x.rotate(rot * Math.PI / 2);
  x.drawImage(src, -w / 2, -h / 2, w, h);
  return c.transferToImageBitmap();
}

/* ---------- perspective warp ---------- */
/**
 * Warps quad of src onto a w × h ImageData (bilinear). Frees src as soon as its pixels are
 * read, and reads only the pixels under the quad.
 */
function warp(src, quad, w, h) {
  // pre-shrink the photo when the output is much smaller, to avoid aliasing
  const qw = Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2])), qh = Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]));
  const r = Math.max(w / qw, h / qh);
  if (r < 0.6) {
    const f = Math.min(1, r * 1.3);
    const c = new OffscreenCanvas(Math.max(1, Math.round(src.width * f)), Math.max(1, Math.round(src.height * f)));
    const x = c.getContext('2d', { willReadFrequently:true }); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height);
    free(src);
    src = c; quad = quad.map(([a, b]) => [a * f, b * f]);
  }
  // A convex quad's interior maps inside its bounding box, so read only that (+2 px for
  // the bilinear neighbours). The clamps below then only bite at the photo's own edges.
  let x0 = 0, y0 = 0, x1 = src.width, y1 = src.height;
  if (isConvex(quad)) {
    const xs = quad.map(p => p[0]), ys = quad.map(p => p[1]);
    x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2); x1 = Math.min(src.width, Math.ceil(Math.max(...xs)) + 2);
    y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2); y1 = Math.min(src.height, Math.ceil(Math.max(...ys)) + 2);
  }
  const sw = x1 - x0, sh = y1 - y0;
  const sd = src.getContext('2d', { willReadFrequently:true }).getImageData(x0, y0, sw, sh).data;
  free(src);
  const H = homography(quad, w, h);
  const out = new ImageData(w, h), od = out.data;
  for (let y = 0; y < h; y++) {
    const v = y + 0.5;
    for (let x = 0; x < w; x++) {
      const u = x + 0.5, den = H[6]*u + H[7]*v + 1;
      let X = (H[0]*u + H[1]*v + H[2]) / den - 0.5 - x0, Y = (H[3]*u + H[4]*v + H[5]) / den - 0.5 - y0;
      if (X < 0) X = 0; else if (X > sw - 1.001) X = sw - 1.001;
      if (Y < 0) Y = 0; else if (Y > sh - 1.001) Y = sh - 1.001;
      const xi = X | 0, yi = Y | 0, fx = X - xi, fy = Y - yi;
      const i00 = (yi * sw + xi) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4, o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const a = sd[i00+c] + (sd[i10+c] - sd[i00+c]) * fx, b2 = sd[i01+c] + (sd[i11+c] - sd[i01+c]) * fx;
        od[o+c] = a + (b2 - a) * fy;
      }
      od[o+3] = 255;
    }
  }
  free(sd);
  return out;
}

/* ---------- scan look: shadow removal + levels / threshold ---------- */
/** Applies the look (bw | grey | colour) to img in place and returns it. */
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
    free(g);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = 255 / bgAt(x, y), o = (y*w+x) * 4;
      for (let c = 0; c < 3; c++) d[o+c] = lv(d[o+c] * k, 25, 242, 1.1);
    }
    return img;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y*w+x; g[i] = Math.min(255, g[i] * 255 / bgAt(x, y)); }
  if (look === 'grey') {
    for (let i = 0; i < n; i++) { const v = lv(g[i], 45, 238, 1.2); d[i*4] = d[i*4+1] = d[i*4+2] = v; }
    free(g);
    return img;
  }
  // Black & white: adaptive threshold on the shading-corrected image. The window sums come
  // from column sums over a sliding band of rows, not a full integral image: a few rows of
  // memory instead of 8 bytes a pixel. The sums are exact either way (g holds float32
  // values >= 0.114 or 0, which float64 adds without rounding at these sizes).
  const r = Math.max(4, Math.round(Math.max(w, h) / 70));
  const col = new Float64Array(w), pre = new Float64Array(w + 1);
  let ya = 0, yb = 0; // rows [ya, yb) are summed in col
  for (let y = 0; y < h; y++) {
    const na = Math.max(0, y - r), nb = Math.min(h, y + r + 1);
    for (; yb < nb; yb++) for (let x = 0, o = yb * w; x < w; x++) col[x] += g[o + x];
    for (; ya < na; ya++) for (let x = 0, o = ya * w; x < w; x++) col[x] -= g[o + x];
    for (let x = 0; x < w; x++) pre[x + 1] = pre[x] + col[x];
    const rows = yb - ya;
    for (let x = 0; x < w; x++) {
      const xa = Math.max(0, x - r), xb = Math.min(w, x + r + 1);
      const mean = (pre[xb] - pre[xa]) / (rows * (xb - xa)), v = g[y*w+x];
      const black = v < 110 || (v < mean * 0.86 && v < 215);
      const o = (y*w+x) * 4; d[o] = d[o+1] = d[o+2] = black ? 0 : 255;
    }
  }
  free(g);
  return img;
}

/** One layout item (a page placed on a sheet) rendered at a DPI: decode, warp, enhance. */
async function renderItem(it, dpi, look) {
  const p = it.page, src = await decode(p.file);
  const quad = unturnQuad(p.quad, p.rot, src.width, src.height);
  return enhance(warp(src, quad, px(it.w, dpi), px(it.h, dpi)), look);
}

const ops = {
  async load({ file }) {
    const src = await decode(file);
    try {
      const s = THUMB / Math.max(src.width, src.height);
      const thumb = scaled(src, Math.max(1, Math.round(src.width * s)), Math.max(1, Math.round(src.height * s)));
      const { quad, confident } = detectDocument(src); // on the decoded photo, up to 3200 px
      return [{ w:src.width, h:src.height, quad, confident, thumb }, [thumb]];
    } finally { free(src); }
  },
  async view({ file, rot, max }) {
    const src = await decode(file);
    try {
      const s = Math.min(1, max / Math.max(src.width, src.height));
      const bmp = scaled(src, Math.round(src.width * s), Math.round(src.height * s), rot);
      return [bmp, [bmp]];
    } finally { free(src); }
  },
  async scan({ pages, fit, orient, look, fmt, minB, maxB, startDpi, presetQ }, progress) {
    const sheets = layoutSheets(pages, fit, orient);
    const res = await makeScan(sheets, { look, fmt, minB, maxB, startDpi, presetQ }, (it, dpi) => renderItem(it, dpi, look), progress);
    return [res, []];
  },
};

self.onmessage = async ({ data: { id, op, ...args } }) => {
  try {
    const [value, transfer] = await ops[op](args, text => self.postMessage({ id, progress:text }));
    self.postMessage({ id, value }, transfer);
  } catch (e) {
    self.postMessage({ id, error: (e && e.message) || String(e) || 'failed' });
  }
};
