// Quads, homography and the layout of scans on A4 sheets. Pure functions, no DOM.
// A quad is four [x, y] points in the order tl, tr, br, bl.

export const A4W = 210, A4H = 297, MM_PT = 72 / 25.4; // mm, and PDF points per mm
export const CARD_W = 85.6, CARD_H = 53.98;            // ID-1 card, mm

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Millimetres to pixels at a DPI, at least 1. */
export const px = (mm, dpi) => Math.max(1, Math.round(mm / 25.4 * dpi));

export function polyArea(q) { let a = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i+1)%4]; a += x1*y2 - x2*y1; } return a / 2; }

/** Width / height of the document a quad outlines. */
export function quadAspect(q) {
  const w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2, h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  return w / Math.max(1, h);
}

/** The whole image ({width, height}), less a 2% margin: the fallback when no document is found. */
export function fullQuad(src) { const m = 0.02, W = src.width, H = src.height; return [[W*m, H*m], [W*(1-m), H*m], [W*(1-m), H*(1-m)], [W*m, H*(1-m)]]; }

/** Sorts a quad into tl, tr, br, bl in case handles were crossed. */
export function orderQuad(q) {
  const s = q.map(p => p[0] + p[1]), d = q.map(p => p[0] - p[1]);
  const idx = f => q[f];
  const tl = idx(s.indexOf(Math.min(...s))), br = idx(s.indexOf(Math.max(...s)));
  const tr = idx(d.indexOf(Math.max(...d))), bl = idx(d.indexOf(Math.min(...d)));
  const set = new Set([tl, tr, br, bl]); return set.size === 4 ? [tl, tr, br, bl] : q;
}

/** The quad after its image (of height H) turns a quarter clockwise: (x,y) -> (H - y, x). */
export function rotateQuadCW(quad, H) {
  const q = quad.map(([x, y]) => [H - y, x]);
  return [q[3], q[0], q[1], q[2]]; // keep tl,tr,br,bl order
}

/** The quad after its image (w × h) turns rot quarter turns clockwise. */
export function turnQuad(quad, rot, w, h) {
  let q = quad, H = h, W = w;
  for (let k = 0; k < rot; k++) { q = rotateQuadCW(q, H); [W, H] = [H, W]; }
  return q;
}

/**
 * A quad drawn on the image turned rot quarter turns clockwise, in the pixels of the unturned
 * image (w × h). The corners keep their order, so tl is still the output's top-left.
 */
export function unturnQuad(quad, rot, w, h) {
  let q = quad;
  for (let k = rot; k > 0; k--) {
    const H = (k - 1) % 2 ? w : h; // the image's height before the k-th turn
    q = q.map(([x, y]) => [y, H - x]);
  }
  return q;
}

/** Size of a w × h image after rot quarter turns. */
export const turnedSize = (w, h, rot) => (rot % 2 ? [h, w] : [w, h]);

/** True when the quad is convex, so the warp only reads pixels inside its bounding box. */
export function isConvex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = [q[i], q[(i + 1) % 4], q[(i + 2) % 4]];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (!z) return false;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

/** Gaussian elimination, n × n. Changes A and b. */
export function solve(A, b) {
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

/** The 3 × 3 homography (9 numbers) mapping output (u,v) in a w × h image to source (X,Y). */
export function homography(quad, w, h) {
  const dst = [[0,0],[w,0],[w,h],[0,h]], A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = dst[i], [X, Y] = quad[i];
    A.push([x, y, 1, 0, 0, 0, -x*X, -y*X]); b.push(X);
    A.push([0, 0, 0, x, y, 1, -x*Y, -y*Y]); b.push(Y);
  }
  return solve(A, b).concat(1);
}

/**
 * Lays pages out on A4 sheets (mm, origin top-left).
 * fit: fill | keep | card; orient: port | land | auto.
 * Returns [{W, H, items:[{page, x, y, w, h}]}].
 */
export function layoutSheets(pages, fit, orient) {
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
    const land = orient === 'land' || (orient === 'auto' && a > 1.05);
    if (orient !== 'auto' && land !== (a > 1)) { // turn sideways content a quarter turn instead of squashing it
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
