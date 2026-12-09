// Synthetic photos with known corners, for the edge-detection benchmark (specs/detect.spec.js).
// This file runs in the browser (the spec injects it into a blank page), draws every scene on
// an OffscreenCanvas and returns the document's true corners. Fake data only: a page of
// made-up text bars, or a fake ID card; nothing here is a real document or photo.
//
//   Scenes.list            [{id, desc, expect}]   expect: 'ok' (corners should be found) or
//                                                  'fallback' (no usable page: not confident)
//   await Scenes.make(id)  {canvas, truth, W, H}  truth: tl, tr, br, bl of the document in
//                                                  the canvas's pixels, or null for no document
window.Scenes = (() => {
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rad = d => d * Math.PI / 180;

  function mulberry(seed) {
    return () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // value noise on a random lattice, for wood grain and table texture
  const NL = 128;
  function lattice(rnd) { const a = new Float32Array(NL * NL); for (let i = 0; i < a.length; i++) a[i] = rnd(); return a; }
  function vnoise(lat, x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const x0 = ((xi % NL) + NL) % NL, y0 = ((yi % NL) + NL) % NL, x1 = (x0 + 1) % NL, y1 = (y0 + 1) % NL;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = lat[y0 * NL + x0], b = lat[y0 * NL + x1], c = lat[y1 * NL + x0], d = lat[y1 * NL + x1];
    return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
  }

  /** Gaussian elimination, n × n (changes A and b). */
  function solve(A, b) {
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
  /** Homography h (8 numbers) mapping the four points `from` onto `to`. */
  function homog(from, to) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = from[i], [X, Y] = to[i];
      A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X);
      A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y);
    }
    return solve(A, b);
  }

  /**
   * The document's corners in the frame: a sheet of aspect w:h (height 1) turned by roll (in
   * the image plane), pitch and yaw (degrees), seen from a camera 2.2 sheet-heights away,
   * scaled so its bounding box fills `fill` of the frame, centred at (cx, cy) in 0..1.
   */
  function pose({ W, H, aspect, roll = 0, pitch = 0, yaw = 0, fill, cx = 0.5, cy = 0.5 }) {
    const D = 2.2, pts = [[-aspect / 2, -0.5], [aspect / 2, -0.5], [aspect / 2, 0.5], [-aspect / 2, 0.5]];
    const [cr, sr, cp, sp, cyw, syw] = [Math.cos(rad(roll)), Math.sin(rad(roll)), Math.cos(rad(pitch)), Math.sin(rad(pitch)), Math.cos(rad(yaw)), Math.sin(rad(yaw))];
    const p = pts.map(([x, y]) => {
      const X = x * cyw, Z = -x * syw;                      // yaw about the vertical axis
      const Y2 = y * cp - Z * sp, Z2 = y * sp + Z * cp;     // pitch about the horizontal axis
      const X3 = X * cr - Y2 * sr, Y3 = X * sr + Y2 * cr;   // roll in the image plane
      const z = Z2 + D;
      return [X3 * D / z, Y3 * D / z];
    });
    const xs = p.map(a => a[0]), ys = p.map(a => a[1]);
    const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
    const s = fill * Math.min(W / bw, H / bh), mx = (Math.max(...xs) + Math.min(...xs)) / 2, my = (Math.max(...ys) + Math.min(...ys)) / 2;
    return p.map(([x, y]) => [cx * W + (x - mx) * s, cy * H + (y - my) * s]);
  }

  /** Signed area of a quad (positive when clockwise on screen, y down). */
  const area = q => q.reduce((s, p, i) => s + p[0] * q[(i + 1) % 4][1] - q[(i + 1) % 4][0] * p[1], 0) / 2;
  /** Unit normal of edge i pointing into the quad. */
  function inward(q, i) {
    const p = q[i], n = q[(i + 1) % 4], dx = n[0] - p[0], dy = n[1] - p[1], l = Math.hypot(dx, dy), s = area(q) > 0 ? 1 : -1;
    return [-dy / l * s, dx / l * s];
  }

  /* ---------- what is on the page ---------- */
  /** A page of fake text bars (A4 proportions) or a fake ID card, as RGBA pixels. */
  function texture(kind, paper, seed) {
    const rnd = mulberry(seed);
    const card = kind === 'card', w = card ? 856 : 1000, h = card ? 540 : 1414;
    const c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = `rgb(${paper})`; x.fillRect(0, 0, w, h);
    if (card) {
      x.fillStyle = 'rgb(200,90,40)'; x.fillRect(0, 0, w, 92);
      x.fillStyle = 'rgb(250,250,250)'; x.fillRect(30, 20, 420, 50);
      x.fillStyle = 'rgb(140,140,150)'; x.fillRect(34, 128, 220, 280);
      x.fillStyle = 'rgb(30,30,30)';
      for (let i = 0; i < 4; i++) x.fillRect(290, 140 + i * 66, 300 + ((i * 53) % 200), 24);
      x.fillStyle = 'rgb(20,60,140)'; x.fillRect(34, 450, 400, 40);
    } else {
      x.fillStyle = 'rgb(25,25,25)'; x.fillRect(110, 100, 560, 44);
      x.fillStyle = 'rgb(40,40,40)'; x.fillRect(110, 190, 780, 20);
      let y = 280;
      while (y < 1180) {
        let xx = 110;
        const end = 880 - rnd() * 140;
        while (xx < end) { const ww = 28 + rnd() * 90; x.fillStyle = `rgb(${28 + rnd() * 30},${28 + rnd() * 30},${28 + rnd() * 30})`; x.fillRect(xx, y, Math.min(ww, end - xx), 14); xx += ww + 14; }
        y += 34;
      }
      x.strokeStyle = 'rgb(30,60,160)'; x.lineWidth = 6; x.strokeRect(640, 1210, 240, 110);
    }
    return { w, h, data: x.getImageData(0, 0, w, h).data };
  }

  /* ---------- backgrounds: (x, y, out) writes a colour to out ---------- */
  function background(spec, rnd) {
    const lat = lattice(rnd), lat2 = lattice(rnd), k = spec.bg;
    if (k.type === 'solid') {
      const [r, g, b] = k.rgb;
      return (x, y, out) => { const n = (vnoise(lat, x * 0.01, y * 0.01) - 0.5) * (k.var || 0); out[0] = r + n; out[1] = g + n; out[2] = b + n; };
    }
    if (k.type === 'wood') {
      return (x, y, out) => {
        const grain = vnoise(lat, x * 0.0016, y * 0.05) - 0.5, rings = Math.sin(y * 0.045 + 6 * vnoise(lat2, x * 0.0012, y * 0.004));
        const t = clamp(0.5 + 0.28 * rings + 0.35 * grain + 0.2 * (vnoise(lat2, x * 0.02, y * 0.02) - 0.5), 0, 1);
        out[0] = lerp(120, 196, t); out[1] = lerp(80, 146, t); out[2] = lerp(45, 92, t);
      };
    }
    // tiles: grout lines in two directions, so straight lines run near the page's edges
    const [r, g, b] = k.rgb, ca = Math.cos(rad(k.angle)), sa = Math.sin(rad(k.angle));
    return (x, y, out) => {
      const u = x * ca + y * sa, v = -x * sa + y * ca;
      const du = Math.abs(((u % k.period) + k.period) % k.period - k.period / 2), dv = Math.abs(((v % k.period) + k.period) % k.period - k.period / 2);
      const line = Math.max(du, dv) > k.period / 2 - k.width ? 1 : 0, n = (vnoise(lat, x * 0.02, y * 0.02) - 0.5) * 8;
      out[0] = (line ? k.grout[0] : r) + n; out[1] = (line ? k.grout[1] : g) + n; out[2] = (line ? k.grout[2] : b) + n;
    };
  }

  /* ---------- light: a gradient, a cast shadow, vignetting ---------- */
  function lighting(spec, W, H) {
    const L = spec.light || {}, fs = [];
    if (L.grad) {
      const ca = Math.cos(rad(L.grad.angle)), sa = Math.sin(rad(L.grad.angle)), len = Math.hypot(W, H);
      fs.push((x, y) => lerp(L.grad.a, L.grad.b, clamp(((x - W / 2) * ca + (y - H / 2) * sa) / len + 0.5, 0, 1)));
    }
    if (L.shadow) { // a bar-shaped shadow (a hand, a phone) with a soft edge
      const s = L.shadow, ca = Math.cos(rad(s.angle)), sa = Math.sin(rad(s.angle));
      fs.push((x, y) => {
        const d = (x - s.cx * W) * ca + (y - s.cy * H) * sa;
        const inside = clamp(0.5 + (d + s.width / 2) / s.soft, 0, 1) * clamp(0.5 - (d - s.width / 2) / s.soft, 0, 1);
        return 1 - (1 - s.k) * inside;
      });
    }
    if (L.vignette) fs.push((x, y) => 1 - L.vignette * (((x / W - 0.5) ** 2 + (y / H - 0.5) ** 2) * 2));
    return fs.length ? (x, y) => { let m = 1; for (const f of fs) m *= f(x, y); return m; } : null;
  }

  /* ---------- things on the table ---------- */
  function capsule(x, from, to, r) { // a thick line with round ends
    x.beginPath(); x.moveTo(from[0], from[1]); x.lineTo(to[0], to[1]);
    x.lineWidth = r * 2; x.lineCap = 'round'; x.stroke();
  }
  /** A thumb or finger coming from outside the page along angle dir and ending at tip. */
  function finger(x, tip, dir, len, r) {
    const cx = Math.cos(dir), cy = Math.sin(dir), base = [tip[0] - cx * len, tip[1] - cy * len], n = [-cy, cx];
    const g = x.createLinearGradient(tip[0] - n[0] * r, tip[1] - n[1] * r, tip[0] + n[0] * r, tip[1] + n[1] * r);
    g.addColorStop(0, 'rgb(190,134,106)'); g.addColorStop(0.35, 'rgb(226,176,146)'); g.addColorStop(0.7, 'rgb(214,160,130)'); g.addColorStop(1, 'rgb(176,120,94)');
    x.save(); x.strokeStyle = g; capsule(x, base, tip, r);
    x.strokeStyle = 'rgba(60,30,20,.35)'; x.lineWidth = 3; x.lineCap = 'butt';
    x.beginPath(); x.moveTo(base[0] + n[0] * r, base[1] + n[1] * r); x.lineTo(tip[0] + n[0] * r, tip[1] + n[1] * r);
    x.arc(tip[0], tip[1], r, dir + Math.PI / 2, dir - Math.PI / 2, true); x.lineTo(base[0] - n[0] * r, base[1] - n[1] * r); x.stroke();
    x.fillStyle = 'rgba(245,215,200,.8)'; // nail
    x.beginPath(); x.ellipse(tip[0] - cx * r * 0.5, tip[1] - cy * r * 0.5, r * 0.55, r * 0.4, dir, 0, 6.3); x.fill();
    x.restore();
  }
  function overlay(x, o, W, H, truth) {
    x.save();
    if (o.type === 'pen') {
      x.strokeStyle = 'rgb(28,36,92)'; capsule(x, [o.a[0] * W, o.a[1] * H], [o.b[0] * W, o.b[1] * H], o.r);
      x.strokeStyle = 'rgb(235,235,235)'; capsule(x, [o.a[0] * W, o.a[1] * H], [lerp(o.a[0], o.b[0], 0.18) * W, lerp(o.a[1], o.b[1], 0.18) * H], o.r * 0.6);
    } else if (o.type === 'coin') {
      const g = x.createRadialGradient(o.c[0] * W - 10, o.c[1] * H - 10, 4, o.c[0] * W, o.c[1] * H, o.r);
      g.addColorStop(0, 'rgb(220,200,140)'); g.addColorStop(1, 'rgb(130,110,60)');
      x.fillStyle = g; x.beginPath(); x.ellipse(o.c[0] * W, o.c[1] * H, o.r, o.r * 0.9, 0.3, 0, 6.3); x.fill();
    } else if (o.type === 'sheet') { // another sheet of paper lying nearby (a distractor)
      x.translate(o.c[0] * W, o.c[1] * H); x.rotate(rad(o.angle));
      x.fillStyle = `rgb(${o.paper})`; x.fillRect(-o.w / 2, -o.h / 2, o.w, o.h);
      x.fillStyle = 'rgba(40,40,40,.8)'; for (let i = 0; i < 14; i++) x.fillRect(-o.w / 2 + 30, -o.h / 2 + 40 + i * (o.h - 80) / 14, o.w * (0.4 + 0.4 * ((i * 37) % 10) / 10), 9);
    } else if (o.type === 'block') { // a dark object (a phone, a stapler)
      x.translate(o.c[0] * W, o.c[1] * H); x.rotate(rad(o.angle));
      x.fillStyle = 'rgb(22,24,28)'; x.fillRect(-o.w / 2, -o.h / 2, o.w, o.h);
      x.fillStyle = 'rgb(60,64,74)'; x.fillRect(-o.w / 2 + 14, -o.h / 2 + 14, o.w - 28, o.h - 28);
    } else if (o.type === 'finger-edge') { // pushing in from outside at fraction t along edge i
      const a = truth[o.edge], b = truth[(o.edge + 1) % 4], n = inward(truth, o.edge);
      const p = [lerp(a[0], b[0], o.t) + n[0] * o.depth, lerp(a[1], b[1], o.t) + n[1] * o.depth];
      finger(x, p, Math.atan2(n[1], n[0]), o.len, o.r);
    } else if (o.type === 'finger-corner') { // over corner k, pushing in along the diagonal
      const c = truth[o.corner], m = truth.reduce((s, q) => [s[0] + q[0] / 4, s[1] + q[1] / 4], [0, 0]);
      const d = Math.hypot(m[0] - c[0], m[1] - c[1]), ux = (m[0] - c[0]) / d, uy = (m[1] - c[1]) / d;
      finger(x, [c[0] + ux * o.depth, c[1] + uy * o.depth], Math.atan2(uy, ux), o.len, o.r);
    }
    x.restore();
  }

  /* ---------- the scenes ---------- */
  const DARK = { type: 'solid', rgb: [40, 36, 34], var: 6 };
  const CREAM = [250, 248, 242];
  const SCENES = {
    easy: {
      desc: 'cream paper on a dark desk, mild tilt',
      expect: 'ok', seed: 1, frame: [2400, 3200], paper: CREAM, bg: DARK, noise: 3,
      page: { aspect: 0.707, fill: 0.78, roll: 6, pitch: 10, yaw: 8 },
    },
    low_contrast: {
      desc: 'light paper on a light table (luminance differs by about 30)',
      expect: 'ok', seed: 2, frame: [2400, 3200], paper: [240, 238, 230], bg: { type: 'solid', rgb: [206, 200, 188], var: 8 }, noise: 3,
      page: { aspect: 0.707, fill: 0.78, roll: 4, pitch: 8, yaw: -6 },
    },
    very_low_contrast: {
      desc: 'white paper on a pale table (luminance differs by about 15)',
      expect: 'ok', seed: 3, frame: [2400, 3200], paper: [238, 236, 228], bg: { type: 'solid', rgb: [221, 216, 206], var: 6 }, noise: 3,
      page: { aspect: 0.707, fill: 0.78, roll: -5, pitch: 8, yaw: 6 },
    },
    shade_gradient: {
      desc: 'illumination falling from 100% to 40% across the page, plus vignetting',
      expect: 'ok', seed: 4, frame: [2400, 3200], paper: CREAM, bg: { type: 'solid', rgb: [70, 64, 60], var: 6 }, noise: 3,
      light: { grad: { angle: 55, a: 1.05, b: 0.4 }, vignette: 0.3 },
      page: { aspect: 0.707, fill: 0.8, roll: -8, pitch: 6, yaw: 5 },
    },
    cast_shadow: {
      desc: 'a hard-edged bar of shadow across the page and the desk',
      expect: 'ok', seed: 5, frame: [2400, 3200], paper: CREAM, bg: { type: 'solid', rgb: [96, 88, 80], var: 6 }, noise: 3,
      light: { shadow: { angle: 20, cx: 0.55, cy: 0.62, width: 620, soft: 18, k: 0.42 } },
      page: { aspect: 0.707, fill: 0.8, roll: 5, pitch: 9, yaw: -7 },
    },
    wood_clutter: {
      desc: 'wood-grain table with a pen over the page edge, a coin, a second sheet and a phone nearby',
      expect: 'ok', seed: 6, frame: [2400, 3200], paper: CREAM, bg: { type: 'wood' }, noise: 3,
      page: { aspect: 0.707, fill: 0.62, roll: 9, pitch: 8, yaw: 6, cx: 0.42, cy: 0.46 },
      overlays: [
        { type: 'sheet', c: [0.84, 0.82], w: 700, h: 520, angle: -14, paper: [246, 244, 238] },
        { type: 'block', c: [0.2, 0.9], w: 560, h: 280, angle: 12 },
        { type: 'coin', c: [0.9, 0.12], r: 90 },
        { type: 'pen', a: [0.12, 0.16], b: [0.42, 0.075], r: 14 },
      ],
    },
    tiles_lines: {
      desc: 'tiled table: straight grout lines run near and parallel to the page edges',
      expect: 'ok', seed: 7, frame: [2400, 3200], paper: CREAM, noise: 3,
      bg: { type: 'tiles', rgb: [150, 150, 146], grout: [236, 236, 232], angle: 7, period: 430, width: 7 },
      page: { aspect: 0.707, fill: 0.72, roll: 7, pitch: 6, yaw: 4 },
    },
    rotated_35: {
      desc: 'page rotated 35 degrees in the frame, with some tilt',
      expect: 'ok', seed: 8, frame: [2400, 3200], paper: CREAM, bg: DARK, noise: 3,
      page: { aspect: 0.707, fill: 0.86, roll: 35, pitch: 12, yaw: 6 },
    },
    strong_perspective: {
      desc: 'camera tilted about 35 degrees from the page (strong perspective)',
      expect: 'ok', seed: 9, frame: [2400, 3200], paper: CREAM, bg: { type: 'solid', rgb: [58, 54, 50], var: 6 }, noise: 3,
      page: { aspect: 0.707, fill: 0.82, roll: -10, pitch: 36, yaw: 22 },
    },
    finger_edge: {
      desc: 'a thumb pressing on the middle of the left edge',
      expect: 'ok', seed: 10, frame: [2400, 3200], paper: CREAM, bg: DARK, noise: 3,
      page: { aspect: 0.707, fill: 0.78, roll: 4, pitch: 8, yaw: 6 },
      overlays: [{ type: 'finger-edge', edge: 3, t: 0.5, depth: 150, len: 520, r: 95 }],
    },
    finger_corner: {
      desc: 'a thumb covering the bottom-right corner (the corner itself is hidden)',
      expect: 'ok', seed: 11, frame: [2400, 3200], paper: CREAM, bg: DARK, noise: 3,
      page: { aspect: 0.707, fill: 0.78, roll: -4, pitch: 8, yaw: -6 },
      overlays: [{ type: 'finger-corner', corner: 2, depth: 190, len: 560, r: 105 }],
    },
    fills_frame: {
      desc: 'the page fills the frame, about 3% of desk showing at the edges',
      expect: 'ok', seed: 12, frame: [2400, 3200], paper: CREAM, bg: DARK, noise: 3,
      page: { aspect: 0.75, fill: 0.95, roll: 1.5, pitch: 3, yaw: 2 },
    },
    partly_out: {
      desc: 'the page runs out of the frame on the left and at the bottom',
      expect: 'fallback', seed: 13, frame: [2400, 3200], paper: CREAM, bg: DARK, noise: 3,
      page: { aspect: 0.707, fill: 1.2, roll: 5, pitch: 6, yaw: 4, cx: 0.62, cy: 0.62 },
    },
    id_card: {
      desc: 'coloured ID card on a light table of similar brightness',
      expect: 'ok', seed: 14, frame: [3200, 2400], paper: [120, 170, 220], kind: 'card', bg: { type: 'solid', rgb: [190, 180, 165], var: 10 }, noise: 3,
      page: { aspect: 1.586, fill: 0.55, roll: -12, pitch: 10, yaw: 8 },
    },
    id_card_dark: {
      desc: 'the same ID card on a dark desk',
      expect: 'ok', seed: 15, frame: [3200, 2400], paper: [120, 170, 220], kind: 'card', bg: DARK, noise: 3,
      page: { aspect: 1.586, fill: 0.55, roll: 15, pitch: 8, yaw: -8 },
    },
    jpeg_noise: {
      desc: 'sensor noise, a soft focus and heavy JPEG compression (quality 22)',
      expect: 'ok', seed: 16, frame: [2400, 3200], paper: CREAM, bg: { type: 'solid', rgb: [78, 72, 68], var: 8 }, noise: 16, soft: 4, jpeg: 0.22,
      page: { aspect: 0.707, fill: 0.78, roll: 12, pitch: 15, yaw: -10 },
    },
    // Scenes 18-25 were added after the detector was tuned on the ones above: nothing was
    // adjusted for them.
    low_contrast_shadow: {
      desc: 'light paper on a light table, with a light gradient and a soft shadow bar across both',
      expect: 'ok', seed: 18, frame: [2400, 3200], paper: [240, 238, 230], bg: { type: 'solid', rgb: [204, 198, 188], var: 8 }, noise: 4,
      light: { grad: { angle: 70, a: 1.0, b: 0.6 }, shadow: { angle: -30, cx: 0.4, cy: 0.5, width: 420, soft: 60, k: 0.7 } },
      page: { aspect: 0.707, fill: 0.8, roll: -7, pitch: 9, yaw: 5 },
    },
    noisy_low_contrast: {
      desc: 'light paper on a light table, noisy, soft and JPEG quality 30',
      expect: 'ok', seed: 19, frame: [2400, 3200], paper: [240, 238, 230], bg: { type: 'solid', rgb: [205, 200, 190], var: 8 }, noise: 14, soft: 3.5, jpeg: 0.3,
      page: { aspect: 0.707, fill: 0.78, roll: 8, pitch: 10, yaw: -6 },
    },
    yellow_pad_wood: {
      desc: 'yellow legal pad on a wood table',
      expect: 'ok', seed: 20, frame: [2400, 3200], paper: [240, 222, 120], bg: { type: 'wood' }, noise: 4,
      page: { aspect: 0.707, fill: 0.74, roll: -15, pitch: 12, yaw: 10 },
    },
    dark_booklet: {
      desc: 'a dark navy booklet on a light table (the page is darker than the table)',
      expect: 'ok', seed: 21, frame: [2400, 3200], paper: [38, 44, 78], bg: { type: 'solid', rgb: [200, 196, 188], var: 8 }, noise: 3,
      page: { aspect: 0.75, fill: 0.7, roll: 10, pitch: 8, yaw: -5 },
    },
    small_page_clutter: {
      desc: 'a page filling half the frame on a wood table with a pen, a coin, a sheet and a phone',
      expect: 'ok', seed: 22, frame: [2400, 3200], paper: CREAM, bg: { type: 'wood' }, noise: 4,
      page: { aspect: 0.707, fill: 0.5, roll: -20, pitch: 10, yaw: 8, cx: 0.5, cy: 0.42 },
      overlays: [
        { type: 'sheet', c: [0.5, 0.86], w: 800, h: 480, angle: 4, paper: [246, 244, 238] },
        { type: 'block', c: [0.84, 0.3], w: 300, h: 560, angle: -8 },
        { type: 'coin', c: [0.12, 0.8], r: 100 },
        { type: 'pen', a: [0.1, 0.62], b: [0.9, 0.7], r: 15 },
      ],
    },
    two_thumbs: {
      desc: 'two thumbs holding the page by the middle of its left and right edges, strong perspective',
      expect: 'ok', seed: 23, frame: [2400, 3200], paper: CREAM, bg: { type: 'solid', rgb: [60, 56, 52], var: 8 }, noise: 4,
      light: { grad: { angle: 20, a: 1.0, b: 0.65 } },
      page: { aspect: 0.707, fill: 0.8, roll: 8, pitch: 26, yaw: 15 },
      overlays: [{ type: 'finger-edge', edge: 3, t: 0.45, depth: 130, len: 520, r: 90 }, { type: 'finger-edge', edge: 1, t: 0.55, depth: 130, len: 520, r: 90 }],
    },
    landscape_page: {
      desc: 'a landscape page in a landscape frame, turned 20 degrees',
      expect: 'ok', seed: 24, frame: [3200, 2400], paper: CREAM, bg: { type: 'solid', rgb: [64, 60, 56], var: 8 }, noise: 4,
      page: { aspect: 1.414, fill: 0.8, roll: 20, pitch: 10, yaw: -8 },
    },
    thumb_corner_shadow: {
      desc: 'a thumb over the top-left corner and a shadow bar across the page',
      expect: 'ok', seed: 25, frame: [2400, 3200], paper: CREAM, bg: { type: 'solid', rgb: [92, 86, 80], var: 8 }, noise: 4,
      light: { shadow: { angle: -25, cx: 0.5, cy: 0.5, width: 500, soft: 25, k: 0.5 } },
      page: { aspect: 0.707, fill: 0.8, roll: -6, pitch: 8, yaw: 6 },
      overlays: [{ type: 'finger-corner', corner: 0, depth: 170, len: 520, r: 100 }],
    },
    no_document: {
      desc: 'a wood table, a coin and a pen, no page at all',
      expect: 'fallback', seed: 17, frame: [2400, 3200], paper: CREAM, bg: { type: 'wood' }, noise: 3, none: true,
      overlays: [{ type: 'coin', c: [0.5, 0.5], r: 140 }, { type: 'pen', a: [0.2, 0.3], b: [0.7, 0.34], r: 14 }],
    },
  };

  /**
   * A random scene (for the sweep): a page of random size, pose, paper and table, with
   * random noise, shadow, finger and clutter. The page is always fully inside the frame.
   */
  function random(seed) {
    const r = mulberry(seed * 104729 + 7), pick = a => a[Math.floor(r() * a.length)], between = (a, b) => a + (b - a) * r();
    const land = r() < 0.2, frame = land ? [3200, 2400] : [2400, 3200];
    const bgs = [
      { type: 'solid', rgb: [40, 36, 34], var: 6 }, { type: 'solid', rgb: [90, 84, 78], var: 8 }, { type: 'solid', rgb: [150, 145, 138], var: 8 },
      { type: 'solid', rgb: [206, 200, 188], var: 8 }, { type: 'wood' }, { type: 'tiles', rgb: [140, 140, 136], grout: [230, 230, 226], angle: between(-10, 10), period: between(350, 600), width: 7 },
    ];
    const papers = [[250, 248, 242], [255, 255, 255], [240, 238, 230], [240, 222, 120], [225, 235, 245]];
    const bg = pick(bgs), paper = pick(papers);
    const spec = {
      desc: `random ${seed}`, expect: 'ok', seed: 1000 + seed, frame, paper, bg, noise: between(3, 10), soft: between(2, 3.5),
      page: { aspect: land ? 1.414 : 0.707, fill: between(0.55, 0.88), roll: between(-32, 32), pitch: between(0, 30), yaw: between(-20, 20), cx: 0.5 + between(-0.05, 0.05), cy: 0.5 + between(-0.05, 0.05) },
      overlays: [],
    };
    if (r() < 0.4) spec.light = { shadow: { angle: between(-60, 60), cx: between(0.3, 0.7), cy: between(0.3, 0.7), width: between(300, 700), soft: between(15, 80), k: between(0.45, 0.8) } };
    else if (r() < 0.5) spec.light = { grad: { angle: between(0, 180), a: 1.05, b: between(0.5, 0.9) }, vignette: 0.2 };
    if (r() < 0.3) spec.overlays.push({ type: 'finger-edge', edge: Math.floor(r() * 4), t: between(0.3, 0.7), depth: between(100, 160), len: 520, r: between(80, 100) });
    if (r() < 0.3) spec.overlays.push({ type: 'pen', a: [between(0, 0.3), between(0.02, 0.98)], b: [between(0.6, 1), between(0.02, 0.98)], r: 14 });
    if (r() < 0.2) spec.jpeg = between(0.2, 0.5);
    // the whole page must be in the frame: shrink it until it is
    for (let k = 0; k < 20; k++) {
      const q = pose({ W: frame[0], H: frame[1], ...spec.page });
      if (q.every(([x, y]) => x > 0.012 * frame[0] && x < 0.988 * frame[0] && y > 0.012 * frame[1] && y < 0.988 * frame[1])) break;
      spec.page.fill *= 0.96;
    }
    return spec;
  }

  /** Draws scene `id` (or a spec from random()). Returns {canvas, truth (null when there is no document), W, H}. */
  async function make(id) {
    const S = typeof id === 'object' ? id : SCENES[id], [W, H] = S.frame, rnd = mulberry(S.seed * 7919);
    const truth = S.none ? null : pose({ W, H, ...S.page });
    const bgAt = background(S, rnd), lit = lighting(S, W, H), soft = S.soft || 2.2;
    const canvas = new OffscreenCanvas(W, H), ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.createImageData(W, H), d = img.data, out = [0, 0, 0];
    let inv = null, tex = null, edges = null, bb = null;
    if (truth) {
      tex = texture(S.kind || 'page', S.paper, S.seed);
      inv = homog(truth, [[0, 0], [1, 0], [1, 1], [0, 1]]);
      edges = truth.map((p, i) => [...inward(truth, i), p]);
      const xs = truth.map(p => p[0]), ys = truth.map(p => p[1]);
      bb = [Math.floor(Math.min(...xs)) - 4, Math.floor(Math.min(...ys)) - 4, Math.ceil(Math.max(...xs)) + 4, Math.ceil(Math.max(...ys)) + 4];
    }
    const t = tex && tex.data;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        bgAt(x, y, out);
        let r = out[0], g = out[1], b = out[2];
        if (truth && x >= bb[0] && x <= bb[2] && y >= bb[1] && y <= bb[3]) {
          let s = 1e9;
          for (let i = 0; i < 4; i++) { const e = edges[i], v = e[0] * (x - e[2][0]) + e[1] * (y - e[2][1]); if (v < s) s = v; }
          const a = clamp(0.5 + s / soft, 0, 1);
          if (a > 0) {
            const den = inv[6] * x + inv[7] * y + 1;
            const u = clamp((inv[0] * x + inv[1] * y + inv[2]) / den, 0, 1), v = clamp((inv[3] * x + inv[4] * y + inv[5]) / den, 0, 1);
            const fx = u * (tex.w - 1), fy = v * (tex.h - 1), xi = Math.min(tex.w - 2, fx | 0), yi = Math.min(tex.h - 2, fy | 0), tx = fx - xi, ty = fy - yi;
            const i00 = (yi * tex.w + xi) * 4, i10 = i00 + 4, i01 = i00 + tex.w * 4, i11 = i01 + 4;
            r = lerp(r, lerp(lerp(t[i00], t[i10], tx), lerp(t[i01], t[i11], tx), ty), a);
            g = lerp(g, lerp(lerp(t[i00 + 1], t[i10 + 1], tx), lerp(t[i01 + 1], t[i11 + 1], tx), ty), a);
            b = lerp(b, lerp(lerp(t[i00 + 2], t[i10 + 2], tx), lerp(t[i01 + 2], t[i11 + 2], tx), ty), a);
          }
        }
        const m = lit ? lit(x, y) : 1, o = (y * W + x) * 4;
        d[o] = r * m; d[o + 1] = g * m; d[o + 2] = b * m; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    for (const o of S.overlays || []) overlay(ctx, o, W, H, truth);
    if (S.noise) { // sensor noise, a little of it per colour channel
      const im2 = ctx.getImageData(0, 0, W, H), e = im2.data, nr = mulberry(S.seed + 99);
      for (let i = 0; i < e.length; i += 4) {
        const n = (nr() + nr() + nr() - 1.5) * S.noise * 2;
        e[i] += n; e[i + 1] += n * 0.9 + (nr() - 0.5) * S.noise; e[i + 2] += n * 1.1 + (nr() - 0.5) * S.noise;
      }
      ctx.putImageData(im2, 0, 0);
    }
    if (S.jpeg) { // a real JPEG round trip, as the browser decodes a phone photo
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: S.jpeg });
      const bmp = await createImageBitmap(blob), c2 = new OffscreenCanvas(W, H), x2 = c2.getContext('2d', { willReadFrequently: true });
      x2.drawImage(bmp, 0, 0); bmp.close();
      return { canvas: c2, truth, W, H };
    }
    return { canvas, truth, W, H };
  }

  return { random, list: Object.entries(SCENES).map(([id, s]) => ({ id, desc: s.desc, expect: s.expect })), make };
})();
