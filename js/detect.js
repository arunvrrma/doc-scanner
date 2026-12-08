// Automatic corner detection: Otsu threshold on a downscaled copy, then the extreme points
// of the largest bright connected component (the paper on a darker surface).
import { fullQuad, polyArea } from './geometry.js';

/** The document's quad in src's pixels, or fullQuad(src) when none is found. */
export function detectQuad(src) {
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
