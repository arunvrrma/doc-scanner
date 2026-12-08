// Size targeting, in the pipeline worker: walk down a DPI ladder, search the JPEG quality,
// and pad up to a minimum.
//
// To keep memory flat, the search renders only the first sheet (the sample) and estimates
// the whole output from it. Then every other sheet is rendered once, at the DPI and quality
// it chose. If the whole output misses the limit after all, the search runs again with its
// estimate scaled by the miss, and the other sheets are rendered again. With one sheet the
// estimate is exact, so nothing is rendered twice.
import { assemble, canDeflate, dataBytes, outputSize, prepareSheet, previews } from './encode.js';

const DPIS = [300, 250, 200, 150, 120, 100, 85, 72];
const Q_HI = 0.92, Q_LO = 0.30, Q_OK = 0.5; // prefer more DPI over higher JPEG quality: sharper text
const RETRIES = 2; // full re-renders allowed when the estimate was too low

/**
 * Renders and encodes the sheets so the largest file fits [minB, maxB] bytes.
 * opts: {look, fmt, minB, maxB, startDpi, presetQ}. render(item, dpi) returns an item's
 * ImageData; progress(text) reports each step.
 * Returns {files:[{blob, ext}], dpi, q (null for 1-bit), padded, previews:[Blob], sheets:[{W, H}],
 * minB, maxB, fmt, look}.
 */
export async function makeScan(sheets, { look, fmt, minB, maxB, startDpi, presetQ }, render, progress = () => {}) {
  const bits = fmt === 'pdf' && look === 'bw' && canDeflate();
  const n = sheets.length, sample = sheets[0], rest = sheets.slice(1);
  const area = sh => sh.items.reduce((a, it) => a + it.w * it.h, 0);
  const restShare = rest.reduce((a, sh) => a + area(sh), 0) / area(sample);
  let factor = 1; // how far the last full render was above the estimate

  /** Estimated size of the largest output file, from the sample's encoding e. */
  const estimate = e => {
    if (fmt === 'jpg') return e.jpeg.length * factor; // one file per sheet
    return (outputSize([sample], [e], fmt) + dataBytes(e) * restShare + 400 * rest.length) * factor;
  };

  /** Renders the sample at dpi and runs fn on it. */
  const atDpi = async (dpi, fn) => {
    progress(n > 1 ? `Page 1 of ${n}: trying ${dpi} DPI` : `Fitting size… trying ${dpi} DPI`);
    const s = await prepareSheet(sample, dpi, fmt, bits, render);
    try { return await fn(s); } finally { s.close(); }
  };

  /** The highest DPI from `from` down, then the highest quality, whose estimate fits maxB. */
  async function search(from) {
    let fallback = null;
    for (const dpi of DPIS.filter(d => d <= from)) {
      const r = await atDpi(dpi, async s => {
        if (bits) { const e = await s.encode(0); return estimate(e) <= maxB ? { best:{ e, dpi, q:null } } : { fallback:{ e, dpi, q:null } }; }
        const hi = await s.encode(Q_HI);
        if (estimate(hi) <= maxB) return { best:{ e:hi, dpi, q:Q_HI } };
        const lo = await s.encode(Q_LO);
        if (estimate(lo) > maxB) return { fallback:{ e:lo, dpi, q:Q_LO } };
        let a = Q_LO, b = Q_HI, got = { e:lo, dpi, q:Q_LO };
        for (let k = 0; k < 6; k++) { const m = (a + b) / 2, e = await s.encode(m); if (estimate(e) <= maxB) { a = m; got = { e, dpi, q:m }; } else b = m; }
        return got.q >= Q_OK ? { best:got } : { low:got };
      });
      if (r.best) return r.best;
      if (r.fallback) fallback = r.fallback;
      if (r.low && (!fallback || !fallback.ok)) fallback = { ...r.low, ok:true };
    }
    return fallback;
  }

  /** Every sheet encoded at the choice's DPI and quality; the sample's encoding is reused. */
  async function renderAll(choice, pass) {
    const encs = [choice.e];
    for (let i = 0; i < rest.length; i++) {
      progress(`Page ${i + 2} of ${n}` + (pass ? ', again, smaller' : ''));
      const s = await prepareSheet(rest[i], choice.dpi, fmt, bits, render);
      try { encs.push(await s.encode(choice.q ?? Q_HI)); } finally { s.close(); }
    }
    return encs;
  }

  let best;
  if (!isFinite(maxB)) {
    const q = presetQ || Q_HI;
    best = { e: await atDpi(startDpi, s => s.encode(q)), dpi:startDpi, q };
  } else {
    best = await search(startDpi);
  }
  // too small for a minimum? try more detail first (padding comes last)
  if (minB && estimate(best.e) < minB) {
    for (const dpi of DPIS.filter(d => d > best.dpi).reverse()) {
      if (estimate(best.e) >= minB) break;
      const e = await atDpi(dpi, s => s.encode(Q_HI));
      if (estimate(e) <= maxB) best = { e, dpi, q: bits ? null : Q_HI }; else break;
    }
  }

  let encs = await renderAll(best, 0);
  for (let k = 1; k <= RETRIES && rest.length && isFinite(maxB); k++) {
    const size = outputSize(sheets, encs, fmt), est = estimate(best.e);
    if (size <= maxB || est > maxB) break; // fits, or the search already knew it couldn't
    factor *= size / est;
    best = await search(best.dpi);
    encs = await renderAll(best, k);
  }

  const padded = !!minB && outputSize(sheets, encs, fmt) < minB;
  progress('Making previews…');
  return {
    files: assemble(sheets, encs, fmt, padded ? minB : 0),
    dpi: best.dpi, q: best.q, padded,
    previews: await previews(sheets, encs, fmt),
    sheets: sheets.map(({ W, H }) => ({ W, H })),
    minB, maxB, fmt, look,
  };
}
