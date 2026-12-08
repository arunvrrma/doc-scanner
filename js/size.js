// Size targeting: walk down a DPI ladder, search the JPEG quality, and pad up to a minimum.
import { layoutSheets } from './geometry.js';
import { renderAt } from './pipeline.js';
import { encodeFiles, canDeflate } from './encode.js';

const DPIS = [300, 250, 200, 150, 120, 100, 85, 72];
const Q_HI = 0.92, Q_LO = 0.30, Q_OK = 0.5; // prefer more DPI over higher JPEG quality: sharper text

/**
 * Byte limits for a preset. Portals differ on 1000 vs 1024: be strict on both ends, and keep
 * a small margin. custom = {min, max} in KB, used by the custom preset.
 */
export function byteLimits(preset, custom) {
  let minKB = preset.min || 0, maxKB = preset.max || 0;
  if (preset.id === 'custom') { minKB = +custom.min || 0; maxKB = +custom.max || 0; }
  return { maxB: maxKB ? maxKB * 1000 - 1500 : Infinity, minB: minKB ? minKB * 1024 + 1500 : 0 };
}

/**
 * Renders and encodes the pages so the largest file fits the preset's limits.
 * opts: {preset, custom:{min, max}, look, fit, orient, fmt}; progress(text) reports each step.
 * Returns {files:[{blob, ext}], dpi, q (null for 1-bit), r (rendered sheets), padded?, minB, maxB, fmt, look}.
 */
export async function makeScan(pages, { preset, custom, look, fit, orient, fmt }, progress = () => {}) {
  const { minB, maxB } = byteLimits(preset, custom);
  const sheets = layoutSheets(pages, fit, orient);
  const bits = fmt === 'pdf' && look === 'bw' && canDeflate();
  const startDpi = preset.dpi || 200;
  const size = fs => Math.max(...fs.map(f => f.blob.size));
  let best = null; // {files, dpi, q}
  if (!isFinite(maxB)) {
    const r = await renderAt(sheets, startDpi, look);
    best = { files: await encodeFiles(r, fmt, look, preset.q || Q_HI, startDpi, 0), dpi:startDpi, q:preset.q || Q_HI, r };
  } else {
    let fallback = null;
    for (const dpi of DPIS.filter(d => d <= startDpi)) {
      progress(`Fitting size… trying ${dpi} DPI`);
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
