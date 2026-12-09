// Document-edge detection for the finished photo, in the pipeline worker. The live
// viewfinder keeps the cheaper detectQuad (detect.js); this one is for accuracy:
//
//  1. a working copy (512 px long) in luminance and two chroma planes, so a card that is as
//     bright as the table but a different colour still has an edge;
//  2. a grey closing of the luminance, which fills in text, pens and other thin dark
//     marks (a text block would otherwise be a rectangle of strong edges), then a blur;
//  3. edge points: the strongest direction across the three planes, thinned to one pixel;
//  4. lines, by an orientation-constrained Hough vote, taking the strongest line, fitting
//     it to its edge points, removing them and going on;
//  5. quads from four of those lines, kept when convex and plausibly shaped (at least 10%
//     of the frame, corner angles of 40 to 140 degrees, corners inside the frame), and
//     scored by how much of their outline is a real edge: inside and outside differ in
//     brightness or colour, in the same direction all along the side, by more than the
//     scene's own texture does. A finger over part of a side, or a shadow across the page,
//     does not spoil that, because only a fraction has to hold;
//  6. each side refined on the full-size photo: the edge is looked for across the side at
//     about 36 places and a robust line is fitted through them; then the quad is moved a
//     hair inward so the crop has no fringe of the table.
//
// detectDocument returns {quad, confident}. With no plausible quad, or a weak one (a side
// that is not an edge, or under 72% of the outline supported), it returns the whole-frame
// fallback and confident:false. When two clearly different outlines are about equally good
// (the page's edge, or the edge of a shadow across it), it returns the better one with
// confident:false. Pure JS, no libraries, nothing loaded.
import { fullQuad, isConvex, orderQuad, polyArea } from './geometry.js';

const WORK = 512;          // long side of the working copy
const NT = 180;            // Hough angle bins (1 degree)
const MAX_LINES = 16;
const MIN_AREA = 0.10;     // of the frame; a smaller "page" is not trusted
const MIN_SIDE = 0.55;     // least supported fraction of any side
const MIN_MEAN = 0.72;     // least supported fraction of the whole outline
const OFF_FRAME = 0.015;   // a corner may lie this far (of the frame) outside it

const rad = d => d * Math.PI / 180;
const wrapPi = a => { a %= Math.PI; return a < 0 ? a + Math.PI : a; };
const angDiff = (a, b) => { const d = Math.abs(wrapPi(a) - wrapPi(b)); return Math.min(d, Math.PI - d); };

/** The photo as an ImageData of at most `size` px on its long side. */
function shrink(src, size) {
  const s = Math.min(1, size / Math.max(src.width, src.height));
  const w = Math.max(8, Math.round(src.width * s)), h = Math.max(8, Math.round(src.height * s));
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, h);
  return { w, h, img: x.getImageData(0, 0, w, h) };
}

/** Binomial blur [1 4 6 4 1] / 16 in both directions, in place (tmp is scratch). */
function blur(a, tmp, w, h) {
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = x > 1 ? x - 2 : 0, x1 = x > 0 ? x - 1 : 0, x3 = x < w - 1 ? x + 1 : w - 1, x4 = x < w - 2 ? x + 2 : w - 1;
      tmp[o + x] = (a[o + x0] + 4 * a[o + x1] + 6 * a[o + x] + 4 * a[o + x3] + a[o + x4]) * 0.0625;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = (y > 1 ? y - 2 : 0) * w, y1 = (y > 0 ? y - 1 : 0) * w, y3 = (y < h - 1 ? y + 1 : h - 1) * w, y4 = (y < h - 2 ? y + 2 : h - 1) * w, o = y * w;
    for (let x = 0; x < w; x++) a[o + x] = (tmp[y0 + x] + 4 * tmp[y1 + x] + 6 * tmp[o + x] + 4 * tmp[y3 + x] + tmp[y4 + x]) * 0.0625;
  }
}

/** Grey dilation (max) or erosion (min) with a (2r+1) square, in place (tmp is scratch). */
function morph(a, tmp, w, h, r, max) {
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      const x1 = Math.min(w - 1, x + r); let m = a[o + Math.max(0, x - r)];
      for (let k = Math.max(0, x - r) + 1; k <= x1; k++) { const v = a[o + k]; if (max ? v > m : v < m) m = v; }
      tmp[o + x] = m;
    }
  }
  for (let y = 0; y < h; y++) {
    const y1 = Math.min(h - 1, y + r), y0 = Math.max(0, y - r);
    for (let x = 0; x < w; x++) {
      let m = tmp[y0 * w + x];
      for (let k = y0 + 1; k <= y1; k++) { const v = tmp[k * w + x]; if (max ? v > m : v < m) m = v; }
      a[y * w + x] = m;
    }
  }
}

/** Luminance (closed, to drop thin dark marks) and two chroma planes, all blurred. */
function planes({ w, h, img }) {
  const n = w * h, d = img.data, Y = new Float32Array(n), U = new Float32Array(n), V = new Float32Array(n), t = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = d[j], g = d[j + 1], b = d[j + 2], y = 0.299 * r + 0.587 * g + 0.114 * b;
    Y[i] = y; U[i] = 0.564 * (b - y); V[i] = 0.713 * (r - y);
  }
  const r = Math.max(1, Math.round(Math.max(w, h) / 256));
  morph(Y, t, w, h, r, true); morph(Y, t, w, h, r, false);
  blur(Y, t, w, h); blur(U, t, w, h); blur(V, t, w, h);
  return { Y, U, V };
}

/** Edge points (thinned), as typed arrays, plus the median gradient (the noise level). */
function findEdges({ Y, U, V }, w, h) {
  const n = w * h, mag = new Float32Array(n), jxx = new Float32Array(n), jyy = new Float32Array(n), jxy = new Float32Array(n);
  const hist = new Uint32Array(256); let count = 0;
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      let a = 0, b = 0, c = 0, gx, gy;
      gx = (Y[i + 1] - Y[i - 1]) * 0.5; gy = (Y[i + w] - Y[i - w]) * 0.5; a += gx * gx; b += gy * gy; c += gx * gy;
      gx = (U[i + 1] - U[i - 1]) * 0.5; gy = (U[i + w] - U[i - w]) * 0.5; a += gx * gx; b += gy * gy; c += gx * gy;
      gx = (V[i + 1] - V[i - 1]) * 0.5; gy = (V[i + w] - V[i - w]) * 0.5; a += gx * gx; b += gy * gy; c += gx * gy;
      jxx[i] = a; jyy[i] = b; jxy[i] = c;
      const m = Math.sqrt((a + b) / 2 + Math.sqrt(((a - b) / 2) ** 2 + c * c));
      mag[i] = m; hist[Math.min(255, (m * 4) | 0)]++; count++;
    }
  }
  let acc = 0, med = 0; for (let k = 0; k < 256; k++) { acc += hist[k]; if (acc >= count / 2) { med = k / 4; break; } }
  const Tm = Math.max(3, 3.5 * med);
  const xs = [], ys = [], th = [], wt = [], ec = [], es = [];
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, m = mag[i];
      if (m < Tm) continue;
      const t = 0.5 * Math.atan2(2 * jxy[i], jxx[i] - jyy[i]), nx = Math.cos(t), ny = Math.sin(t);
      const x1 = Math.round(x + nx), y1 = Math.round(y + ny), x2 = Math.round(x - nx), y2 = Math.round(y - ny);
      if (m < mag[y1 * w + x1] || m <= mag[y2 * w + x2]) continue; // not the ridge of the edge
      xs.push(x); ys.push(y); th.push(wrapPi(t)); ec.push(nx); es.push(ny); wt.push(Math.min(1, m / (2 * Tm)));
    }
  }
  return { xs: Float32Array.from(xs), ys: Float32Array.from(ys), th: Float32Array.from(th), ec: Float32Array.from(ec), es: Float32Array.from(es), wt: Float32Array.from(wt), med, Tm };
}

/** Lines {th, c, s, rho, votes}: n·p = rho with n = (c, s), found by Hough voting with removal. */
function houghLines(E, w, h) {
  const N = E.xs.length, diag = Math.hypot(w, h), rho0 = w + 3, nR = Math.ceil(diag + w) + 8, COS9 = Math.cos(rad(9));
  const acc = new Float32Array(NT * nR), used = new Uint8Array(N), lines = [];
  const C = new Float32Array(NT + 12), S = new Float32Array(NT + 12); // angles -6 .. 185 degrees
  for (let k = 0; k < NT + 12; k++) { C[k] = Math.cos(rad(k - 6)); S[k] = Math.sin(rad(k - 6)); }
  const vote = (p, sign) => { // each point votes for the lines within 3 degrees of its edge direction
    const t0 = Math.round(E.th[p] * NT / Math.PI), x = E.xs[p], y = E.ys[p], wt = sign * E.wt[p];
    for (let dt = -3; dt <= 3; dt++) {
      let t = t0 + dt, r = x * C[t + 6] + y * S[t + 6];
      if (t < 0) { t += NT; r = -r; } else if (t >= NT) { t -= NT; r = -r; }
      acc[t * nR + Math.round(r + rho0)] += wt;
    }
  };
  for (let p = 0; p < N; p++) vote(p, 1);
  const minVotes = 0.12 * Math.min(w, h);
  // the points within tol px of the line (c, s, rho) and within 9 degrees of its direction
  const near = (c, s, rho, tol) => {
    const sel = [];
    for (let p = 0; p < N; p++) {
      if (used[p] || Math.abs(E.ec[p] * c + E.es[p] * s) < COS9 || Math.abs(E.xs[p] * c + E.ys[p] * s - rho) > tol) continue;
      sel.push(p);
    }
    return sel;
  };
  const take = sel => { for (const p of sel) { used[p] = 1; vote(p, -1); } };
  for (let round = 0; round < MAX_LINES; round++) {
    let best = 0, bt = -1, br = -1;
    for (let t = 0; t < NT; t++) {
      const o = t * nR;
      for (let r = 1; r < nR - 1; r++) { const v = acc[o + r - 1] + acc[o + r] + acc[o + r + 1]; if (v > best) { best = v; bt = t; br = r; } }
    }
    if (bt < 0 || best < minVotes) break;
    let th = rad(bt), rho = br - rho0, line = null, sel = [];
    for (const tol of [2.5, 1.6]) { // fit to the points near the line, twice
      const c = Math.cos(th), s = Math.sin(th);
      sel = near(c, s, rho, tol);
      if (sel.length < 6) { line = null; break; }
      let sw = 0, mx = 0, my = 0;
      for (const p of sel) { sw += E.wt[p]; mx += E.xs[p] * E.wt[p]; my += E.ys[p] * E.wt[p]; }
      mx /= sw; my /= sw;
      let sxx = 0, sxy = 0, syy = 0;
      for (const p of sel) { const dx = E.xs[p] - mx, dy = E.ys[p] - my, q = E.wt[p]; sxx += q * dx * dx; sxy += q * dx * dy; syy += q * dy * dy; }
      th = wrapPi(0.5 * Math.atan2(2 * sxy, sxx - syy) + Math.PI / 2); // the normal of the principal axis
      rho = mx * Math.cos(th) + my * Math.sin(th);
      line = { th, c: Math.cos(th), s: Math.sin(th), rho, votes: sw, n: sel.length };
    }
    if (!line) { take(near(Math.cos(rad(bt)), Math.sin(rad(bt)), br - rho0, 2.5)); continue; } // too few points for a fit
    take(near(line.c, line.s, line.rho, 2.5));
    if (line.votes >= minVotes) lines.push(line);
  }
  return lines;
}

const meet = (a, b) => { const det = a.c * b.s - a.s * b.c; return [(a.rho * b.s - a.s * b.rho) / det, (a.c * b.rho - a.rho * b.c) / det]; };

/** Bilinear value of plane p (w × h) at pixel coordinates (x, y), or NaN outside it. */
function at(p, w, h, x, y) {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return NaN;
  const xi = Math.min(w - 2, x | 0), yi = Math.min(h - 2, y | 0), fx = x - xi, fy = y - yi, i = yi * w + xi;
  return p[i] + (p[i + 1] - p[i]) * fx + (p[i + w] - p[i]) * fy + (p[i + w + 1] - p[i + 1] - p[i + w] + p[i]) * fx * fy;
}

const med3 = (a, b, c) => (a > b ? (b > c ? b : a > c ? c : a) : (a > c ? a : b > c ? c : b));
const OFFS = [3, 5.5, 8]; // px inside and outside a side where its two colours are read

/**
 * How much of the outline of q is a real edge: per side, the fraction of sample points where
 * the colour inside differs from the colour outside by at least tc, in the same direction
 * (colour space) as along the rest of that side. Each colour is the median of three readings
 * 3 to 8 px away, so a line thinner than that (grout, a pen's edge) is not an edge. A page edge
 * changes the same way all along; wood grain does not. score favours long, strong, well supported
 * outlines (the support counts squared, so one weak side costs more than a short one).
 */
function outlineSupport(q, P, w, h, tc, floor) {
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  const sides = [], planes = [P.Y, P.U, P.V];
  for (let i = 0; i < 4; i++) {
    const [x0, y0] = q[i], [x1, y1] = q[(i + 1) % 4], L = Math.hypot(x1 - x0, y1 - y0), tx = (x1 - x0) / L, ty = (y1 - y0) / L;
    let nx = -ty, ny = tx; if ((cx - x0) * nx + (cy - y0) * ny < 0) { nx = -nx; ny = -ny; }
    const steps = Math.max(8, Math.round(L / 2.5)), dv = new Float32Array(steps * 3), ok = new Uint8Array(steps), ref = [0, 0, 0];
    for (let k = 0; k < steps; k++) {
      const t = 0.03 + 0.94 * (k + 0.5) / steps, px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t;
      let m = 0;
      for (let c = 0; c < 3; c++) {
        const p = planes[c];
        const a1 = at(p, w, h, px + nx * OFFS[0], py + ny * OFFS[0]), a2 = at(p, w, h, px + nx * OFFS[1], py + ny * OFFS[1]), a3 = at(p, w, h, px + nx * OFFS[2], py + ny * OFFS[2]);
        const b1 = at(p, w, h, px - nx * OFFS[0], py - ny * OFFS[0]), b2 = at(p, w, h, px - nx * OFFS[1], py - ny * OFFS[1]), b3 = at(p, w, h, px - nx * OFFS[2], py - ny * OFFS[2]);
        const d = med3(a1, a2, a3) - med3(b1, b2, b3);
        if (d !== d) { m = 0; dv[k * 3] = dv[k * 3 + 1] = dv[k * 3 + 2] = 0; break; } // outside the frame
        dv[k * 3 + c] = d; m += Math.abs(d);
      }
      if (m >= tc) { ok[k] = 1; ref[0] += dv[k * 3]; ref[1] += dv[k * 3 + 1]; ref[2] += dv[k * 3 + 2]; }
    }
    sides.push({ steps, dv, ok, L, ref });
    if (floor) { // give up on an outline as soon as one side is clearly not an edge
      let good = 0; for (let k = 0; k < steps; k++) if (ok[k]) good++;
      if (good / steps < floor) return null;
    }
  }
  const fr = [], len = [];
  let score = 0;
  for (const sd of sides) {
    let good = 0, strength = 0; const rl = Math.hypot(sd.ref[0], sd.ref[1], sd.ref[2]) || 1;
    for (let k = 0; k < sd.steps; k++) {
      if (!sd.ok[k]) continue;
      const m = Math.hypot(sd.dv[k * 3], sd.dv[k * 3 + 1], sd.dv[k * 3 + 2]);
      if ((sd.dv[k * 3] * sd.ref[0] + sd.dv[k * 3 + 1] * sd.ref[1] + sd.dv[k * 3 + 2] * sd.ref[2]) / (m * rl) >= 0.5) { good++; strength += m; }
    }
    const f = good / sd.steps; fr.push(f); len.push(sd.L);
    score += sd.L * f * f * (good ? Math.min(3, strength / good / tc) : 0);
  }
  const total = len.reduce((a, b) => a + b, 0);
  return { fr, len, mean: fr.reduce((s, f, i) => s + f * len[i], 0) / total, min: Math.min(...fr), score };
}

/**
 * The least colour change across 14 px that counts as an edge: well above the noise, and above
 * the texture of the scene (the 70th percentile of that change over the whole image, which
 * pages' edges are too few to move), so wood grain and the like don't count as edges.
 */
function edgeContrast({ Y, U, V }, w, h, med) {
  const hist = new Uint32Array(512); let n = 0;
  for (let y = 7; y < h - 7; y += 5) {
    for (let x = 7; x < w - 7; x += 5) {
      const i = y * w + x;
      for (const o of [7, 7 * w]) {
        const c = Math.abs(Y[i + o] - Y[i - o]) + Math.abs(U[i + o] - U[i - o]) + Math.abs(V[i + o] - V[i - o]);
        hist[Math.min(511, c | 0)]++; n++;
      }
    }
  }
  let acc = 0, p70 = 0; for (let k = 0; k < 512; k++) { acc += hist[k]; if (acc >= 0.7 * n) { p70 = k; break; } }
  return Math.max(7, 5 * med, 1.6 * p70);
}

/** True when a quad's corners all have an interior angle of 40 to 140 degrees. */
function anglesOk(q) {
  for (let i = 0; i < 4; i++) {
    const a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
    const ux = a[0] - b[0], uy = a[1] - b[1], vx = c[0] - b[0], vy = c[1] - b[1];
    const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy));
    if (cos > Math.cos(rad(40)) || cos < Math.cos(rad(140))) return false;
  }
  return true;
}

/** The best-supported quad among four of the lines, or null. */
function bestQuad(lines, P, w, h, tc) {
  const n = lines.length, cand = [], m = OFF_FRAME;
  const OPP = rad(38), ADJ = rad(33);
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) {
    const L = [lines[a], lines[b], lines[c], lines[d]];
    for (const [p, q, r, t] of [[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2]]) {
      if (angDiff(L[p].th, L[q].th) > OPP || angDiff(L[r].th, L[t].th) > OPP) continue;
      if (angDiff(L[p].th, L[r].th) < ADJ || angDiff(L[p].th, L[t].th) < ADJ || angDiff(L[q].th, L[r].th) < ADJ || angDiff(L[q].th, L[t].th) < ADJ) continue;
      const quad = [meet(L[p], L[r]), meet(L[r], L[q]), meet(L[q], L[t]), meet(L[t], L[p])];
      if (quad.some(([x, y]) => !(x > -m * w && x < w * (1 + m) && y > -m * h && y < h * (1 + m)))) continue;
      if (!isConvex(quad) || Math.abs(polyArea(quad)) < MIN_AREA * w * h || !anglesOk(quad)) continue;
      cand.push({ quad, votes: L[0].votes + L[1].votes + L[2].votes + L[3].votes });
    }
  }
  cand.sort((x, y) => y.votes - x.votes);
  const scored = [];
  for (const c of cand.slice(0, 250)) {
    const s = outlineSupport(c.quad, P, w, h, tc, MIN_SIDE);
    if (!s || s.min < MIN_SIDE) continue; // a side that is not an edge at all: not a page
    scored.push({ quad: c.quad, s });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.s.score - a.s.score);
  const diag = Math.hypot(w, h);
  const best = scored[0];
  // Quads that contain one another are not rivals: a page edge may have structure inside it
  // (a coloured header band, the edge of a shadow) that outlines a smaller quad about as well.
  const encloses = (big, small) => {
    const area = Math.abs(polyArea(big));
    if (area <= Math.abs(polyArea(small)) * 1.03) return false;
    for (const [x, y] of small) for (let i = 0; i < 4; i++) {
      const [x0, y0] = big[i], [x1, y1] = big[(i + 1) % 4], l = Math.hypot(x1 - x0, y1 - y0);
      const d = ((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0)) / l * (polyArea(big) > 0 ? 1 : -1);
      if (d < -0.02 * diag) return false;
    }
    return true;
  };
  // Structure inside a page (a coloured header band) outlines a smaller quad about as well as
  // the page itself: a quad that encloses the best one, with every side clearly an edge and
  // nearly as much support in all, is the page.
  let page = best;
  for (let moved = true; moved;) {
    moved = false;
    for (const c of scored) if (c !== page && c.s.min >= 0.8 && c.s.score >= 0.85 * best.s.score && encloses(c.quad, page.quad)) { page = c; moved = true; break; }
  }
  // a rival: a clearly different outline, not nested, that is almost as well supported
  let rival = 0;
  for (const c of scored) {
    if (c === best || c === page) continue;
    if (c.s.score < 0.85 * best.s.score) break;
    if (encloses(c.quad, best.quad) || encloses(best.quad, c.quad)) continue;
    if (Math.max(...c.quad.map(p => Math.min(...best.quad.map(b => Math.hypot(p[0] - b[0], p[1] - b[1]))))) > 0.05 * diag) { rival = c.s.score / best.s.score; break; }
  }
  return { quad: page.quad, s: page.s, rival };
}

/* ---------- refinement on the full-size photo ---------- */
/** One side's line, A to B in the photo's pixels, refined; returns [A', B'] or null. */
function refineSide(ctx, A, B, W, H, R, inward) {
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]), tx = (B[0] - A[0]) / L, ty = (B[1] - A[1]) / L;
  const nx = inward[0], ny = inward[1], K = 36, pts = [];
  const half = R + 5, size = 2 * half + 1;
  for (let k = 0; k < K; k++) {
    const t = 0.06 + 0.88 * (k + 0.5) / K, cx = A[0] + (B[0] - A[0]) * t, cy = A[1] + (B[1] - A[1]) * t;
    const x0 = Math.floor(cx - half), y0 = Math.floor(cy - half);
    if (x0 < 0 || y0 < 0 || x0 + size > W || y0 + size > H) continue;
    const d = ctx.getImageData(x0, y0, size, size).data;
    const val = (x, y) => { // YUV at continuous (x, y) in the photo, bilinear
      const fx = x - 0.5 - x0, fy = y - 0.5 - y0, xi = Math.floor(fx), yi = Math.floor(fy), ax = fx - xi, ay = fy - yi;
      const o = (yi * size + xi) * 4, o2 = o + size * 4, r = [0, 0, 0];
      for (let c = 0; c < 3; c++) r[c] = (d[o + c] * (1 - ax) + d[o + 4 + c] * ax) * (1 - ay) + (d[o2 + c] * (1 - ax) + d[o2 + 4 + c] * ax) * ay;
      const lum = 0.299 * r[0] + 0.587 * r[1] + 0.114 * r[2];
      return [lum, 0.564 * (r[2] - lum), 0.713 * (r[0] - lum)];
    };
    // profile across the side (averaged along it), offsets -R..R
    const prof = [];
    for (let o = -R; o <= R; o++) {
      const s = [0, 0, 0];
      for (let j = -3; j <= 3; j++) { const v = val(cx + nx * o + tx * j, cy + ny * o + ty * j); s[0] += v[0]; s[1] += v[1]; s[2] += v[2]; }
      prof.push(s.map(v => v / 7));
    }
    const g = [];
    for (let i = 1; i < prof.length - 1; i++) {
      const a = prof[i - 1], b = prof[i + 1];
      // smoothed derivative: the central difference with a [1 2 1] smoothing folded in
      const a2 = i > 1 ? prof[i - 2] : a, b2 = i < prof.length - 2 ? prof[i + 2] : b;
      const dd = [0, 1, 2].map(k => ((b[k] - a[k]) * 2 + (b2[k] - a2[k])) / 6);
      g.push(Math.hypot(dd[0], dd[1], dd[2]));
    }
    let bi = 1, bv = -1; for (let i = 1; i < g.length - 1; i++) if (g[i] > bv) { bv = g[i]; bi = i; }
    if (bv <= 0) continue;
    const l = g[bi - 1], r = g[bi + 1], den = l - 2 * bv + r, sub = den < 0 ? 0.5 * (l - r) / den : 0;
    pts.push({ t: t * L, o: (bi + 1) - R + sub, g: bv });
  }
  if (pts.length < 10) return null;
  const gs = pts.map(p => p.g).sort((a, b) => a - b), gmed = gs[gs.length >> 1];
  let use = pts.filter(p => p.g >= 0.4 * gmed && Math.abs(p.o) < R - 1);
  let a = 0, b = 0;
  for (let it = 0; it < 4 && use.length >= 8; it++) {
    let st = 0, so = 0, stt = 0, sto = 0; for (const p of use) { st += p.t; so += p.o; stt += p.t * p.t; sto += p.t * p.o; }
    const m = use.length, den = m * stt - st * st;
    if (Math.abs(den) < 1e-9) return null;
    b = (m * sto - st * so) / den; a = (so - b * st) / m;
    const res = use.map(p => Math.abs(p.o - (a + b * p.t))), sorted = [...res].sort((x, y) => x - y);
    const lim = Math.max(1.2, 2.5 * 1.4826 * sorted[sorted.length >> 1]);
    const next = use.filter((p, i) => res[i] <= lim);
    if (next.length === use.length) break;
    use = next;
  }
  const span = use.length ? Math.max(...use.map(p => p.t)) - Math.min(...use.map(p => p.t)) : 0;
  if (use.length < 10 || span < 0.35 * L) return null;
  return [[A[0] + nx * a, A[1] + ny * a], [B[0] + nx * (a + b * L), B[1] + ny * (a + b * L)]];
}

/** Refines quad q (photo pixels) side by side; sides that can't be refined stay as they are. */
function refineQuad(src, q, scale) {
  let ctx; try { ctx = src.getContext && src.getContext('2d', { willReadFrequently: true }); } catch { ctx = null; }
  if (!ctx) return q;
  const R = Math.max(6, Math.round(2.5 * scale)), W = src.width, H = src.height;
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  const sides = q.map((A, i) => {
    const B = q[(i + 1) % 4], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
    let nx = -(B[1] - A[1]) / L, ny = (B[0] - A[0]) / L; if ((cx - A[0]) * nx + (cy - A[1]) * ny < 0) { nx = -nx; ny = -ny; }
    return refineSide(ctx, A, B, W, H, R, [nx, ny]) || [A, B];
  });
  const lineOf = ([A, B]) => { const dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy), c = -dy / l, s = dx / l; return { c, s, rho: c * A[0] + s * A[1] }; };
  const Ls = sides.map(lineOf), out = [];
  for (let i = 0; i < 4; i++) {
    const p = meet(Ls[(i + 3) % 4], Ls[i]);
    out.push(Math.hypot(p[0] - q[i][0], p[1] - q[i][1]) <= 3 * R ? p : q[i]);
  }
  return isConvex(out) && Math.abs(polyArea(out)) > 0.8 * Math.abs(polyArea(q)) ? out : q;
}

/**
 * q with every side moved d px inward. The edge found is where the page's brightness is half
 * way to the table's, so a crop right on it keeps a faint dark fringe of the table: a hair
 * inside leaves none.
 */
function inset(q, d) {
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  const Ls = q.map((A, i) => {
    const B = q[(i + 1) % 4], l = Math.hypot(B[0] - A[0], B[1] - A[1]);
    let c = -(B[1] - A[1]) / l, s = (B[0] - A[0]) / l; if ((cx - A[0]) * c + (cy - A[1]) * s < 0) { c = -c; s = -s; }
    return { c, s, rho: c * A[0] + s * A[1] + d }; // inward is along (c, s)
  });
  const out = q.map((_, i) => meet(Ls[(i + 3) % 4], Ls[i]));
  return isConvex(out) ? out : q;
}

/**
 * The document's corners in src's pixels (tl, tr, br, bl) and whether the detector is
 * confident in them. With no plausible quad, or a weak one, it returns the whole-frame
 * fallback (fullQuad) and confident: false.
 */
export function detectDocument(src, { size = WORK, refine = true } = {}) {
  const fallback = { quad: fullQuad(src), confident: false };
  if (src.width < 32 || src.height < 32) return fallback;
  const sm = shrink(src, size), { w, h } = sm;
  const P = planes(sm);
  const E = findEdges(P, w, h);
  if (E.xs.length < 40) return fallback;
  const lines = houghLines(E, w, h);
  if (lines.length < 4) return fallback;
  const tc = edgeContrast(P, w, h, E.med), best = bestQuad(lines, P, w, h, tc);
  if (!best) return fallback;
  const s = best.s;
  if (s.min < MIN_SIDE || s.mean < MIN_MEAN) return fallback;
  const kx = src.width / w, ky = src.height / h;
  let quad = best.quad.map(([x, y]) => [(x + 0.5) * kx, (y + 0.5) * ky]);
  if (refine) quad = refineQuad(src, quad, Math.max(kx, ky));
  const side = Math.min(Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]), Math.hypot(quad[3][0] - quad[0][0], quad[3][1] - quad[0][1]));
  if (refine) quad = inset(quad, Math.max(2, 0.002 * side));
  // keep corners within a hair of the frame, then in the app's order
  quad = orderQuad(quad.map(([x, y]) => [Math.min(src.width, Math.max(0, x)), Math.min(src.height, Math.max(0, y))]));
  if (!isConvex(quad)) return fallback;
  return { quad, confident: !best.rival, support: +s.mean.toFixed(3), weakest: +s.min.toFixed(3), rival: +best.rival.toFixed(2) };
}
