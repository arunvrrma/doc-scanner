// UI state and wiring: the page list, corner editor, settings, result and service worker.
// The pixels are handled in js/pipeline.worker.js; this thread keeps each page as the
// original photo plus its corners and rotation, and small images to show.
import { PRESETS, byteLimits, defaultStem, cleanStem, fileNames } from './presets.js';
import { fullQuad, orderQuad, rotateQuadCW, turnQuad, turnedSize } from './geometry.js';
import { openCamera } from './capture.js';
import { cover } from './ui.js';

/* ---------- state ---------- */
// {file, name, w, h (the photo, at most 3200 px, unturned), rot (quarter turns clockwise),
//  quad:[[x,y]x4] (tl,tr,br,bl, on the turned photo), auto (detected quad, unturned),
//  thumb (small canvas or ImageBitmap of the turned photo), check (an added photo whose
//  automatic corners are not confirmed yet), confident (false when the edge detection was not
//  sure about the corners; undefined counts as confident)}
const pages = [];
let lastUrls = [];
const EDIT_MAX = 2048; // longest side of the photo shown in the corner editor

const $ = id => document.getElementById(id);
const radio = name => document.querySelector(`input[name=${name}]:checked`).value;
// The busy screen covers the page. Its text is a status for screen readers; Cancel, when
// offered, takes the focus, and the focus goes back where it was afterwards.
let busyFrom = null;
const busy = (on, text = 'Working…', cancellable = false) => {
  const box = $('busy'), was = box.classList.contains('on');
  if (on && !was) busyFrom = document.activeElement;
  $('busyText').textContent = on ? text : '';
  $('cancel').hidden = !(on && cancellable);
  box.classList.toggle('on', on);
  if (on && cancellable && !box.contains(document.activeElement)) $('cancel').focus();
  cover('busy', on);
  if (!on && was) {
    const a = document.activeElement, f = busyFrom; busyFrom = null;
    if ((!a || a === document.body || box.contains(a)) && f && f.isConnected) f.focus();
  }
};
// messages stay in the page while empty (role="status"), so they are announced when they change
const note = m => { $('msg').textContent = m; };

/* ---------- the pipeline worker ---------- */
class Cancelled extends Error { constructor() { super('Cancelled'); } }
let worker = null, nextId = 1;
const pending = new Map();
const stopAll = err => { for (const p of pending.values()) p.reject(err); pending.clear(); };
function call(op, args, onProgress) {
  if (!worker) {
    worker = new Worker(new URL('./pipeline.worker.js', import.meta.url), { type:'module' });
    worker.onmessage = ({ data }) => {
      const p = pending.get(data.id); if (!p) return;
      if ('progress' in data) { p.onProgress?.(data.progress); return; }
      pending.delete(data.id);
      if ('error' in data) p.reject(new Error(data.error)); else p.resolve(data.value);
    };
    // a worker that fails to start or runs out of memory: start a fresh one next time
    worker.onerror = e => { e.preventDefault(); worker.terminate(); worker = null; stopAll(new Error(e.message || 'the image worker stopped')); };
  }
  const id = nextId++;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject, onProgress }); worker.postMessage({ id, op, ...args }); });
}
const stopWorker = () => { if (worker) worker.terminate(); worker = null; };
$('cancel').onclick = () => { stopWorker(); stopAll(new Cancelled()); };

const turnCW = src => {
  const c = document.createElement('canvas'); c.width = src.height; c.height = src.width;
  const x = c.getContext('2d'); x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(src, 0, 0); return c;
};
const release = im => { if (im && im.close) im.close(); else if (im) im.width = im.height = 0; };

/* ---------- loading photos ---------- */
// Chosen photos, camera-app photos and live-camera shots take the same path: each Blob goes to
// the worker, which decodes it, finds the corners and makes a thumbnail. The page keeps the
// Blob itself. Every added page is marked check: the user confirms its automatic corners with
// one tap or adjusts them, but Create scan never waits for that.
async function addPhotos(files, { check = true } = {}) {
  if (!files.length) return;
  note('');
  const skipped = [], before = pages.length;
  try {
    for (const [i, f] of files.entries()) {
      busy(true, files.length > 1 ? `Reading photo ${i + 1} of ${files.length}…` : 'Reading the photo…', true);
      try {
        const r = await call('load', { file: f });
        pages.push({ file: f, name: f.name, w: r.w, h: r.h, rot: 0, quad: r.quad, auto: r.quad, thumb: r.thumb, check, confident: r.confident });
      } catch (err) {
        if (err instanceof Cancelled) throw err;
        skipped.push(f.name);
      }
    }
  } catch (err) { if (!(err instanceof Cancelled)) throw err; }
  stopWorker(); // gives its memory back between jobs
  busy(false); renderPages();
  if (skipped.length) note(skippedNote(skipped, files, pages.length > 0));
  announceAdded(before);
}
/** Tells screen readers which pages were added, and in the phone's mode where to go on. */
function announceAdded(before) {
  const n = pages.length - before;
  if (n <= 0) return;
  const unsure = pages.slice(before).filter(p => p.confident === false).length;
  let m = n === 1 ? `Page ${pages.length} added.` : `${n} pages added, ${pages.length} in all.`;
  if (unsure) m += unsure === 1 && n === 1 ? ' Not sure about its edges: please check them.' : ` Not sure about the edges of ${unsure}: please check them.`;
  if (touch()) m += ' Take next page adds another.';
  say(m);
}
const fromInput = e => { const files = [...e.target.files]; e.target.value = ''; return files; };
// real buttons open the (hidden) file inputs, so they work with the keyboard and screen readers
$('fileBtn').onclick = () => $('file').click();
$('camFileBtn').onclick = () => $('camFile').click();
// The phone's own camera app (the file input with capture="environment"), for its full image
// quality: one photo per tap. "Take photo" / "Take next page" at the top and "Take next page"
// under the list both open it. The input is clicked in the tap itself (a user gesture).
// Afterwards the focus goes back to the button that was used.
let camFrom = null;
const takeWithCameraApp = e => { camFrom = e.currentTarget; setRetake(null); $('camFile').click(); };
$('camAppBtn').onclick = takeWithCameraApp;
$('nextBtn').onclick = takeWithCameraApp;
$('file').addEventListener('change', e => addPhotos(fromInput(e)));
// the camera app: a new page, the page being retaken, or (when the viewfinder can't run) the
// fallback button's photo
$('camFile').addEventListener('change', async e => {
  const files = fromInput(e), p = retakeFor, from = camFrom;
  camFrom = null;
  if (p && files.length && pages.includes(p)) { setRetake(null); await replacePhoto(p, files[0], true); } else await addPhotos(files);
  const a = document.activeElement;
  if (from && from.isConnected && !from.hidden && !from.disabled && (!a || a === document.body)) from.focus();
});
// the viewfinder in the app: lower quality than the camera app, so secondary on a phone
$('camBtn').onclick = () => { setRetake(null); openCamera({ onDone: files => addPhotos(files) }); };

/* ---------- phone or desktop ---------- */
// A phone or tablet has a coarse primary pointer (matchMedia pointer: Chrome 41, Safari 9; its
// change event Safari 14). There, the camera app is the main way to take photos and the
// viewfinder is a small extra. On a desktop (fine pointer) the capture attribute is ignored
// by browsers (it opens a plain file picker), so the webcam in the viewfinder is the main
// button and the camera app button is hidden.
const coarse = matchMedia('(pointer: coarse)');
const touch = () => coarse.matches;
if (coarse.addEventListener) coarse.addEventListener('change', () => layoutAdd());
function layoutAdd() {
  const t = touch(), n = pages.length;
  $('camAppBtn').hidden = !t;
  $('camAppBtn').textContent = n ? 'Take next page' : 'Take photo';
  $('nextRow').hidden = !(t && n);
  const live = $('camBtn');
  live.textContent = t ? 'Live camera (lower quality)' : 'Take photos with the webcam';
  live.classList.toggle('primary', !t); live.classList.toggle('minor', t);
  if (t) live.setAttribute('aria-describedby', 'camNote'); else live.removeAttribute('aria-describedby');
  $('liveRow').hidden = !t;
  // the viewfinder button sits under the main ones on a phone, and beside Choose photos on a desktop
  const home = t ? $('liveRow') : $('addRow'), before = t ? $('camNote') : $('fileBtn');
  if (live.parentNode !== home) { const had = document.activeElement === live; home.insertBefore(live, before); if (had) live.focus(); }
  $('camNote').textContent = 'Shows a viewfinder in the app. Its photos are lower quality than the camera app’s.';
  $('addHint').textContent = t
    ? 'One photo per page. Take photo opens your phone’s camera; when you come back, tap Take next page for the next page. Shoot on a dark surface in good light for the best automatic edges, then check the blue outline on each new page.'
    : 'One photo per page. Shoot on a dark surface in good light for the best automatic edges. Take photos with the webcam, or choose photos you already have, then check the blue outline on each new page.';
}
layoutAdd();

/* ---------- retake: the camera for one page ---------- */
// retakeFor is the page being retaken while the viewfinder, or its file-input fallback (when
// the camera can't start), is offered for it.
let retakeFor = null;
function setRetake(p) {
  retakeFor = p;
  $('camFileBtn').textContent = p ? `Take or choose a photo for page ${pages.indexOf(p) + 1}` : 'Take or choose a photo';
}
function retake(p) {
  setRetake(p);
  // a phone: its camera app, opened in this tap (the user gesture); a desktop: the webcam viewfinder
  if (touch()) { camFrom = null; $('camFile').click(); return; }
  openCamera({
    single: true, label: `Retaking page ${pages.indexOf(p) + 1}`,
    onDone: files => { if (files.length) { setRetake(null); replacePhoto(p, files[0], true); } },
  });
}
/** Puts a new photo in place of page p's, with new automatic corners and no rotation. */
async function replacePhoto(p, f, check) {
  note('');
  busy(true, 'Reading the photo…', true);
  try {
    const r = await call('load', { file: f });
    if (pages.includes(p)) {
      release(p.thumb);
      Object.assign(p, { file: f, name: f.name, w: r.w, h: r.h, rot: 0, quad: r.quad, auto: r.quad, thumb: r.thumb, check, confident: r.confident });
      say(`Page ${pages.indexOf(p) + 1} retaken.`);
    } else release(r.thumb);
  } catch (err) {
    if (!(err instanceof Cancelled)) note(`Could not read the new photo “${f.name}”, so page ${pages.indexOf(p) + 1} was not changed.`);
  }
  stopWorker();
  busy(false); renderPages({ page: p, act: 'retake' });
}

/* ---------- photos the browser can't open ---------- */
// HEIC/HEIF (the default on many phones) decodes only in some browsers, so name it plainly.
const isHeic = f => /^image\/hei[cf](-sequence)?$/i.test(f.type) || /\.(heic|heif|hif)$/i.test(f.name);
/** The note for skipped photos: names = the skipped names, files = the File objects chosen. */
function skippedNote(names, files, othersAdded) {
  const list = ns => ns.map(n => `“${n}”`).join(', ');
  const they = ns => ns.length > 1 ? 'they were' : 'it was';
  const heic = names.filter(n => isHeic(files.find(f => f.name === n) || { type:'', name:n }));
  const other = names.filter(n => !heic.includes(n));
  const parts = [];
  if (heic.length) parts.push(`${list(heic)} ${heic.length > 1 ? 'are HEIC photos' : 'is a HEIC photo'}, a format this browser can't open, so ${they(heic)} skipped. Set the camera to save JPEG instead (on iPhone: Settings → Camera → Formats → Most Compatible), or add a JPEG copy of the photo.`);
  if (other.length) parts.push(`Could not read ${list(other)}, so ${they(other)} skipped. The file may be damaged, or in a format this browser can't open: JPEG and PNG photos work.`);
  if (othersAdded) parts.push('The other photos were added.');
  return parts.join(' ');
}

function alertMsg(m) { out = null; $('nameBox').hidden = true; $('shareMsg').textContent = ''; $('result').hidden = false; $('resInfo').textContent = ''; const sp = document.createElement('span'); sp.className = 'bad'; sp.textContent = m; $('resInfo').appendChild(sp); $('resFiles').innerHTML = ''; $('resPreview').innerHTML = ''; }

/* ---------- page list ---------- */
// Each page is a card: the thumbnail with its outline, a grip to drag it (or to move it with
// the arrow keys), and buttons to move it earlier or later, rotate it, adjust its corners,
// retake it and delete it. Deleted pages come back with Undo, the latest first.
const cardPage = new WeakMap(); // <li> -> its page
const undo = [];                // [{page, index}] of deleted pages, the latest last
const UNDO_MAX = 20;

// one message at a time for screen readers; emptied first so that a repeated one is read again
let sayTimer = 0;
const say = m => { clearTimeout(sayTimer); $('pagesLive').textContent = ''; sayTimer = setTimeout(() => { $('pagesLive').textContent = m; }, 100); };

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  earlier: 'M15 5l-7 7 7 7',
  later: 'M9 5l7 7-7 7',
  rotate: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3M20 4v5h-5',
  corners: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  retake: 'M3.5 8h3.5l2-3h6l2 3h3.5v11h-17zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  delete: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
};
function iconButton(act, label, disabled = false) {
  const b = document.createElement('button'); b.type = 'button'; b.dataset.act = act; b.className = act;
  b.setAttribute('aria-label', label); b.title = label; b.disabled = disabled;
  const svg = document.createElementNS(SVG_NS, 'svg'); svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG_NS, 'path'); path.setAttribute('d', ICONS[act]);
  svg.appendChild(path); b.appendChild(svg);
  return b;
}
function textButton(act, text, label) {
  const b = document.createElement('button'); b.type = 'button'; b.dataset.act = act; b.textContent = text;
  b.setAttribute('aria-label', label);
  return b;
}

/** The thumbnail with the outline of the corners. */
function drawThumb(p) {
  const c = document.createElement('canvas'), t = p.thumb;
  const s = t.width / turnedSize(p.w, p.h, p.rot)[0];
  c.width = t.width; c.height = t.height;
  const x = c.getContext('2d'); x.drawImage(t, 0, 0);
  x.strokeStyle = '#1f6feb'; x.lineWidth = 3; x.beginPath();
  p.quad.forEach(([qx, qy], k) => k ? x.lineTo(qx * s, qy * s) : x.moveTo(qx * s, qy * s)); x.closePath(); x.stroke();
  return c;
}

/**
 * Draws the list. focus {page, act}: the control to focus afterwards. Without it, a focused
 * control in the list keeps the focus on its page.
 */
function renderPages(focus) {
  const box = $('pages');
  if (!focus && box.contains(document.activeElement)) {
    const b = document.activeElement.closest('[data-act]'), li = b && b.closest('.page');
    if (li) focus = { page: cardPage.get(li), act: b.dataset.act };
  }
  box.textContent = '';
  const n = pages.length;
  pages.forEach((p, i) => {
    const num = i + 1;
    const li = document.createElement('li'); li.className = p.check ? 'page check' : 'page';
    cardPage.set(li, p);
    const thumb = document.createElement('div'); thumb.className = 'thumb';
    const c = drawThumb(p);
    c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Page ${num}, ${p.name}, with the edges found outlined`);
    const grip = iconButton('grip', `Move page ${num}`);
    grip.setAttribute('aria-describedby', 'gripHelp'); grip.title = 'Drag to move this page';
    thumb.append(c, grip);
    const lbl = document.createElement('div'); lbl.className = 'muted pnum'; lbl.textContent = `Page ${num}`;
    li.append(thumb, lbl);
    if (p.check) {
      const unsure = p.confident === false;
      if (unsure) {
        li.classList.add('unsure');
        const u = document.createElement('div'); u.className = 'unsureNote'; u.id = `unsure${num}`;
        u.textContent = 'Not sure about the edges — please check';
        li.appendChild(u);
      }
      const r = document.createElement('div'); r.className = 'checkRow';
      const ok = textButton('ok', 'Edges OK', `Edges OK on page ${num}`), adjust = textButton('adjust', 'Adjust', `Adjust the edges of page ${num}`);
      if (unsure) { ok.setAttribute('aria-describedby', `unsure${num}`); adjust.setAttribute('aria-describedby', `unsure${num}`); }
      r.append(ok, adjust);
      li.appendChild(r);
    }
    const tools = document.createElement('div'); tools.className = 'tools';
    tools.append(
      iconButton('earlier', `Move page ${num} earlier`, i === 0),
      iconButton('rotate', `Rotate page ${num} clockwise`),
      iconButton('later', `Move page ${num} later`, i === n - 1),
      iconButton('corners', `Adjust the corners of page ${num}`),
      iconButton('retake', `Retake page ${num}`),
      iconButton('delete', `Delete page ${num}`),
    );
    li.appendChild(tools);
    box.appendChild(li);
  });
  $('go').disabled = !n;
  if (retakeFor) setRetake(pages.includes(retakeFor) ? retakeFor : null); // its number may have changed
  const unchecked = pages.filter(p => p.check).length;
  $('checkBar').hidden = unchecked < 2;
  const unsure = pages.filter(p => p.check && p.confident === false).length;
  $('checkText').textContent = `Check the blue outline on the ${unchecked} new pages. Tap Edges OK, or Adjust to move the corners.` + (unsure ? ` ${unsure === 1 ? 'One page is' : `${unsure} pages are`} marked as not sure.` : '');
  layoutAdd();
  if (focus) focusOn(focus.page, focus.act);
}

// where the focus goes when the control asked for is gone or disabled
const FOCUS_NEXT = { earlier: 'later', later: 'earlier', ok: 'corners', adjust: 'corners' };
function focusOn(p, act) {
  const li = [...$('pages').children].find(k => cardPage.get(k) === p);
  if (!li) return;
  for (let a = act; a; a = FOCUS_NEXT[a]) {
    const b = li.querySelector(`[data-act="${a}"]`);
    if (b && !b.disabled) { b.focus(); return; }
  }
  li.querySelector('[data-act="grip"]').focus();
}

function movePage(p, to, act) {
  const from = pages.indexOf(p);
  if (to < 0 || to >= pages.length || to === from) return;
  pages.splice(from, 1); pages.splice(to, 0, p);
  renderPages(act && { page: p, act });
  say(`Page ${from + 1} is now page ${to + 1} of ${pages.length}.`);
}
function rotatePage(p) {
  p.quad = rotateQuadCW(p.quad, turnedSize(p.w, p.h, p.rot)[1]);
  p.rot = (p.rot + 1) % 4;
  const t = p.thumb; p.thumb = turnCW(t); release(t);
  renderPages();
  say(`Page ${pages.indexOf(p) + 1} rotated a quarter turn clockwise.`);
}
function deletePage(p) {
  const index = pages.indexOf(p);
  pages.splice(index, 1);
  undo.push({ page: p, index });
  if (undo.length > UNDO_MAX) release(undo.shift().page.thumb);
  renderPages(); showUndo();
  $('undoBtn').focus();
  say(`Page ${index + 1} deleted. Undo brings it back.`);
}
function showUndo() {
  const last = undo[undo.length - 1];
  $('undoBar').hidden = !last;
  if (last) $('undoText').textContent = `Page ${last.index + 1} deleted.`;
}
$('undoBtn').onclick = () => {
  const u = undo.pop(); if (!u) return;
  const at = Math.min(u.index, pages.length);
  pages.splice(at, 0, u.page);
  renderPages(); showUndo();
  if (undo.length) $('undoBtn').focus(); else focusOn(u.page, 'grip');
  say(`Page ${at + 1} is back.`);
};
const confirmEdges = ps => { ps.forEach(p => { p.check = false; }); renderPages(); };
$('checkAll').onclick = () => {
  const ps = pages.filter(p => p.check);
  confirmEdges(ps);
  say(`Edges confirmed on ${ps.length} pages.`);
};

$('pages').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'), li = b && b.closest('.page');
  if (!li) return;
  const p = cardPage.get(li), i = pages.indexOf(p);
  switch (b.dataset.act) {
    case 'earlier': movePage(p, i - 1, 'earlier'); break;
    case 'later': movePage(p, i + 1, 'later'); break;
    case 'rotate': rotatePage(p); break;
    case 'corners': case 'adjust': openEditor(i); break;
    case 'retake': retake(p); break;
    case 'delete': deletePage(p); break;
    case 'ok': confirmEdges([p]); focusOn(p, 'corners'); say(`Edges confirmed on page ${i + 1}.`); break;
  }
});
// keyboard reorder on the grip: the arrow keys move the page by one, Home and End to the ends
$('pages').addEventListener('keydown', e => {
  const g = e.target.closest('[data-act="grip"]');
  if (!g || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const p = cardPage.get(g.closest('.page')), i = pages.indexOf(p);
  const to = { ArrowLeft: i - 1, ArrowUp: i - 1, ArrowRight: i + 1, ArrowDown: i + 1, Home: 0, End: pages.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  movePage(p, to, 'grip');
});

/* ---------- drag to reorder ---------- */
// Pointer events on the grip (touch, pen and mouse) or, with a mouse, anywhere on the
// thumbnail. The other cards make way while a page is dragged; only they move in the DOM, so
// the dragged card keeps its pointer capture. Near the top or bottom of the window it scrolls.
let drag = null;
const inside = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
$('pages').addEventListener('pointerdown', e => {
  const el = e.target.closest('[data-act="grip"]') || (e.pointerType === 'mouse' && e.target.closest('.thumb canvas'));
  if (!el || drag || e.button !== 0) return;
  const li = el.closest('.page'), r = li.getBoundingClientRect();
  el.setPointerCapture(e.pointerId);
  drag = { li, id: e.pointerId, ox: e.clientX - r.left, oy: e.clientY - r.top, x: e.clientX, y: e.clientY, raf: 0 };
  li.classList.add('dragging');
  e.preventDefault();
  drag.raf = requestAnimationFrame(autoScroll);
});
$('pages').addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  drag.x = e.clientX; drag.y = e.clientY;
  dragMove();
});
function dragMove() {
  const { li, x, y } = drag;
  const kids = [...$('pages').children], hit = kids.find(k => k !== li && inside(k.getBoundingClientRect(), x, y));
  if (hit) {
    const cur = kids.indexOf(li), t = kids.indexOf(hit);
    if (t < cur) li.after(...kids.slice(t, cur)); else li.before(...kids.slice(cur + 1, t + 1));
  }
  li.style.transform = '';
  const r = li.getBoundingClientRect();
  li.style.transform = `translate(${x - drag.ox - r.left}px, ${y - drag.oy - r.top}px)`;
}
function autoScroll() {
  if (!drag) return;
  const edge = 56, y = drag.y, h = innerHeight;
  const v = y < edge ? -Math.ceil((edge - y) / 4) : y > h - edge ? Math.ceil((y - h + edge) / 4) : 0;
  if (v) { scrollBy(0, v); dragMove(); }
  drag.raf = requestAnimationFrame(autoScroll);
}
function endDrag(keep) {
  const { li, raf } = drag;
  cancelAnimationFrame(raf); drag = null;
  li.classList.remove('dragging'); li.style.transform = '';
  const p = cardPage.get(li), from = pages.indexOf(p);
  const order = [...$('pages').children].map(k => cardPage.get(k)), to = order.indexOf(p);
  if (keep && to !== from) {
    pages.splice(0, pages.length, ...order);
    renderPages();
    say(`Page ${from + 1} is now page ${to + 1} of ${pages.length}.`);
  } else renderPages(); // back to the order of the list
}
$('pages').addEventListener('pointerup', e => { if (drag && e.pointerId === drag.id) endDrag(true); });
$('pages').addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) endDrag(false); });
document.addEventListener('keydown', e => { if (drag && e.key === 'Escape') { e.preventDefault(); endDrag(false); } });

/* ---------- corner editor ---------- */
// A dialog over the page. ed.img is the turned photo at up to EDIT_MAX px; ed.W × ed.H is the
// turned photo's size in the pixels the quad uses, and ed.k = ed.img.width / ed.W.
// Keyboard: the focus starts on the first corner and Tab goes through the corners, then the
// buttons (and round again); the arrow keys move the focused corner by 1 px on screen (10 px
// with Shift); Escape cancels. The focus goes back to the button that opened it.
let ed = null;
const CORNERS = ['Top-left corner', 'Top-right corner', 'Bottom-right corner', 'Bottom-left corner'];
const NUDGE = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
async function openEditor(i) {
  const p = pages[i], opener = document.activeElement;
  busy(true, 'Opening the photo…');
  let img;
  try { img = await call('view', { file: p.file, rot: p.rot, max: EDIT_MAX }); }
  catch (err) { busy(false); note('Could not open the photo: ' + err.message); return; }
  finally { stopWorker(); }
  busy(false);
  const [W, H] = turnedSize(p.w, p.h, p.rot);
  ed = { i, page: p, opener, quad: p.quad.map(v => v.slice()), rot: p.rot, img, W, H, k: img.width / W };
  $('editor').setAttribute('aria-label', `Corners of page ${i + 1}`);
  $('editor').classList.add('on');
  cover('editor', true);
  layoutEditor();
  ed.handles[0].focus();
}
function layoutEditor() {
  const wrap = $('edWrap'), c = $('edCanvas');
  const had = ed.handles ? ed.handles.indexOf(document.activeElement) : -1; // keep the focused corner
  wrap.querySelectorAll('.handle').forEach(h => h.remove());
  const W = wrap.clientWidth - 40, H = wrap.clientHeight - 40;
  const s = Math.min(W / ed.W, H / ed.H);
  c.width = Math.round(ed.W * s); c.height = Math.round(ed.H * s);
  ed.scale = s;
  ed.handles = ed.quad.map((pt, k) => {
    const h = document.createElement('button'); h.type = 'button'; h.className = 'handle';
    h.setAttribute('aria-label', CORNERS[k]); h.setAttribute('aria-describedby', 'edHint');
    wrap.appendChild(h);
    h.addEventListener('pointerdown', ev => { h.setPointerCapture(ev.pointerId); ed.drag = k; ev.preventDefault(); h.focus(); });
    h.addEventListener('pointermove', ev => {
      if (ed.drag !== k) return;
      const r = c.getBoundingClientRect();
      placeCorner(k, ev.clientX - r.left, ev.clientY - r.top);
    });
    const end = () => { if (ed) ed.drag = null; hideLoupe(); };
    h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
    h.addEventListener('keydown', ev => {
      const d = NUDGE[ev.key];
      if (!d || ev.altKey || ev.ctrlKey || ev.metaKey) return;
      ev.preventDefault();
      const step = ev.shiftKey ? 10 : 1;
      placeCorner(k, ed.quad[k][0] * ed.scale + d[0] * step, ed.quad[k][1] * ed.scale + d[1] * step);
    });
    h.addEventListener('keyup', ev => { if (NUDGE[ev.key]) hideLoupe(); });
    h.addEventListener('blur', hideLoupe);
    return h;
  });
  drawEditor();
  if (had >= 0) ed.handles[had].focus();
}
const hideLoupe = () => { $('loupe').style.display = 'none'; };
/** Puts corner k at (x, y) in CSS px on the canvas, inside the photo, and shows the magnifier. */
function placeCorner(k, x, y) {
  const c = $('edCanvas');
  x = Math.max(0, Math.min(c.width, x)); y = Math.max(0, Math.min(c.height, y));
  ed.quad[k] = [x / ed.scale, y / ed.scale];
  drawEditor();
  // magnifier
  const L = $('loupe'), lx = L.getContext('2d'), z = 3, sz = 110;
  const sx = ed.quad[k][0], sy = ed.quad[k][1];
  const regionSrc = sz / (z * ed.scale); // photo pixels shown in the loupe
  lx.fillStyle = '#000'; lx.fillRect(0, 0, sz, sz);
  lx.drawImage(ed.img, (sx - regionSrc / 2) * ed.k, (sy - regionSrc / 2) * ed.k, regionSrc * ed.k, regionSrc * ed.k, 0, 0, sz, sz);
  lx.strokeStyle = '#ff3b30'; lx.lineWidth = 1; lx.beginPath(); lx.moveTo(sz/2, 0); lx.lineTo(sz/2, sz); lx.moveTo(0, sz/2); lx.lineTo(sz, sz/2); lx.stroke();
  const off = c.offsetLeft, offT = c.offsetTop;
  L.style.display = 'block';
  L.style.left = (off + x - sz / 2) + 'px';
  L.style.top = (offT + y - sz - 40 < 0 ? offT + y + 40 : offT + y - sz - 40) + 'px';
}
function drawEditor() {
  const c = $('edCanvas'), x = c.getContext('2d'), s = ed.scale;
  x.drawImage(ed.img, 0, 0, c.width, c.height);
  x.fillStyle = 'rgba(31,111,235,.15)'; x.strokeStyle = '#4c9aff'; x.lineWidth = 2;
  x.beginPath(); ed.quad.forEach(([a, b], k) => k ? x.lineTo(a * s, b * s) : x.moveTo(a * s, b * s)); x.closePath(); x.fill(); x.stroke();
  ed.handles.forEach((h, k) => { h.style.left = (c.offsetLeft + ed.quad[k][0] * s) + 'px'; h.style.top = (c.offsetTop + ed.quad[k][1] * s) + 'px'; });
}
const closeEditor = () => { $('editor').classList.remove('on'); hideLoupe(); cover('editor', false); release(ed.img); ed = null; };
function cancelEditor() {
  const { page, opener } = ed;
  closeEditor();
  if (opener && opener.isConnected && !opener.disabled) opener.focus(); else focusOn(page, 'corners');
}
$('edAuto').onclick = () => { const p = pages[ed.i]; ed.quad = turnQuad(p.auto, ed.rot, p.w, p.h); drawEditor(); };
$('edFull').onclick = () => { ed.quad = fullQuad({ width: ed.W, height: ed.H }); drawEditor(); };
$('edRot').onclick = () => {
  const old = ed.img;
  ed.img = turnCW(old); release(old);
  ed.quad = rotateQuadCW(ed.quad, ed.H);
  [ed.W, ed.H] = [ed.H, ed.W]; ed.rot = (ed.rot + 1) % 4;
  layoutEditor();
};
$('edCancel').onclick = cancelEditor;
$('edDone').onclick = () => {
  const p = pages[ed.i];
  for (; p.rot !== ed.rot; p.rot = (p.rot + 1) % 4) { const t = p.thumb; p.thumb = turnCW(t); release(t); }
  p.quad = orderQuad(ed.quad);
  p.check = false; // the corners were looked at
  closeEditor(); renderPages({ page: p, act: 'corners' });
  say(`Corners of page ${pages.indexOf(p) + 1} saved.`);
};
// Escape cancels; Tab stays inside the dialog (round from the last control to the first)
document.addEventListener('keydown', e => { if (ed && e.key === 'Escape') { e.preventDefault(); cancelEditor(); } });
$('editor').addEventListener('keydown', e => {
  if (!ed || e.key !== 'Tab') return;
  const all = [...ed.handles, ...$('edBar').querySelectorAll('button')];
  const first = all[0], last = all[all.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
window.addEventListener('resize', () => { if (ed) layoutEditor(); });

/* ---------- result: file name, Share and Download ---------- */
const kb = b => b >= 1e6 ? (b / 1048576).toFixed(2) + ' MB' : Math.round(b / 1024) + ' KB';
// out: the files of the last scan, {files:[{blob, ext}], ext, fallback (default name stem), links}
let out = null;
const currentNames = () => fileNames(cleanStem($('fileName').value, out.ext) || out.fallback, out.ext, out.files.length);
const asFiles = names => out.files.map((f, i) => new File([f.blob], names[i], { type:f.blob.type }));
function nameLinks() {
  currentNames().forEach((name, i) => { const a = out.links[i]; a.download = name; a.textContent = `Download ${name}`; });
}
$('fileName').addEventListener('input', () => { if (out) nameLinks(); });
// show the name that will be used once the user leaves the field
$('fileName').addEventListener('change', () => { if (out) $('fileName').value = cleanStem($('fileName').value, out.ext) || out.fallback; });
// Web Share with files: Chrome Android 76, Safari 14, Edge 81 / Chrome 89 desktop (Windows,
// ChromeOS). canShare says whether this browser will share these files.
const canShareFiles = files => { try { return !!(navigator.canShare && navigator.share && navigator.canShare({ files })); } catch { return false; } };
function shareFiles() {
  const msg = $('shareMsg'); msg.textContent = '';
  const fail = e => {
    if (e && e.name === 'AbortError') return; // the share sheet was closed
    msg.textContent = 'Sharing did not work' + (e && e.message ? ` (${e.message})` : '') + '. Use Download instead.';
  };
  // called straight from the click: share() needs the user's tap
  try { navigator.share({ files: asFiles(currentNames()) }).catch(fail); } catch (e) { fail(e); }
}

function showResult(res, preset) {
  lastUrls.forEach(u => URL.revokeObjectURL(u)); lastUrls = [];
  $('result').hidden = false;
  const fits = res.files.every(f => f.blob.size <= res.maxB && f.blob.size >= res.minB);
  const sizes = res.files.map(f => kb(f.blob.size)).join(', ');
  const shapes = [...new Set(res.sheets.map(sh => sh.W > sh.H ? 'landscape' : 'portrait'))].join(' + ');
  const detail = `A4 ${shapes} (${shapes === 'landscape' ? '297 × 210' : '210 × 297'} mm), ${res.dpi} DPI` + (res.q != null ? `, JPEG quality ${Math.round(res.q * 100)}%` : ', 1-bit lossless') + (res.padded ? ', padded to the minimum size' : '');
  $('resInfo').innerHTML = `<div class="stat ${fits ? 'ok' : 'bad'}">${res.fmt.toUpperCase()} · ${sizes} ${fits ? '✓ fits' : '✗ could not fit the limit, try Black &amp; white or fewer pages'}</div><div class="muted">${detail}</div>`;

  // name: <preset>-<YYYY-MM-DD>[-n].<ext>, editable until the file is saved or shared
  const n = res.files.length, ext = res.files[0].ext;
  out = { files: res.files, ext, fallback: defaultStem(preset) };
  $('nameBox').hidden = false; $('shareMsg').textContent = '';
  $('fileName').value = out.fallback;
  $('fileExt').textContent = n > 1 ? `-1.${ext} … -${n}.${ext}` : `.${ext}`;

  // Share comes first when the browser can share these files; Download is always there
  const box = $('resFiles'); box.innerHTML = '';
  const share = canShareFiles(asFiles(currentNames()));
  if (share) {
    const b = document.createElement('button'); b.type = 'button'; b.id = 'share'; b.className = 'primary';
    b.textContent = n > 1 ? `Share ${n} files` : 'Share';
    b.onclick = shareFiles; box.appendChild(b);
  }
  out.links = res.files.map(f => {
    const u = URL.createObjectURL(f.blob); lastUrls.push(u);
    const a = document.createElement('a'); a.href = u; a.className = share ? 'btn' : 'btn primary'; box.appendChild(a);
    return a;
  });
  nameLinks();
  // previews, made by the worker from the encoded output
  const pv = $('resPreview'); pv.innerHTML = '';
  for (const b of res.previews) {
    const u = URL.createObjectURL(b); lastUrls.push(u);
    const im = document.createElement('img'); im.src = u; im.alt = 'Scan preview'; pv.appendChild(im);
  }
  $('result').scrollIntoView({ behavior:'smooth' });
}

$('go').onclick = async () => {
  if (!pages.length || $('busy').classList.contains('on')) return;
  let shown = false;
  busy(true, 'Starting…', true);
  try {
    const preset = PRESETS.find(p => p.id === $('preset').value);
    const { minB, maxB } = byteLimits(preset, { min: $('cMin').value, max: $('cMax').value });
    const res = await call('scan', {
      pages: pages.map(({ file, w, h, rot, quad }) => ({ file, w, h, rot, quad })),
      fit: radio('fit'), orient: radio('orient'), look: radio('look'), fmt: radio('fmt'),
      minB, maxB, startDpi: preset.dpi || 200, presetQ: preset.q,
    }, text => busy(true, text, true));
    showResult(res, preset);
    shown = true;
  }
  catch (e) { if (!(e instanceof Cancelled)) { console.error(e); alertMsg('Something went wrong: ' + e.message); shown = true; } }
  stopWorker();
  busy(false);
  // the result (or what went wrong) takes the focus: its heading, described by the result line
  if (shown) $('resTitle').focus();
};

// The worker needs OffscreenCanvas with a 2D context (Chrome 69, Safari 16.4) and module
// workers (Chrome 80, Safari 15).
if (!('OffscreenCanvas' in window) || !('Worker' in window)) {
  note('This browser is too old for the scanner. It needs Chrome or Edge 80 or later, or Safari 16.4 or later.');
  $('file').disabled = true; $('fileBtn').disabled = true; $('camBtn').disabled = true; $('camAppBtn').disabled = true; $('nextBtn').disabled = true;
}

/* ---------- settings UI ---------- */
PRESETS.forEach(p => { const o = document.createElement('option'); o.value = p.id; o.textContent = p.label; $('preset').appendChild(o); });
$('preset').value = 'aadhaar';
function onPreset() {
  const p = PRESETS.find(x => x.id === $('preset').value);
  $('presetHint').textContent = p.hint || '';
  showSource(p);
  $('customBox').hidden = p.id !== 'custom';
  if (p.fmt) document.querySelector(`input[name=fmt][value=${p.fmt}]`).checked = true;
}
// The source is a link the user may open; the app never fetches it.
function showSource(p) {
  const box = $('presetSource'); box.textContent = '';
  if (!p.source) { box.textContent = 'A general size, not a portal\'s own rule: check what your portal asks for.'; return; }
  const a = document.createElement('a'); a.href = p.source.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = p.source.name;
  box.append('Source: ', a, ` (${new URL(p.source.url).hostname}), checked ${p.checked}. Portals change their limits, so check the current notice before you upload.`);
}
$('preset').onchange = onPreset; onPreset();
const fitHints = { fill:'Stretches each photo to a full A4 page. Best for A4 papers and certificates.',
  keep:'Keeps the document\'s own proportions, centred on A4 with a margin.',
  card:'Prints cards at real ID-card size, two per page (e.g. Aadhaar front and back on one sheet).' };
document.querySelectorAll('input[name=fit]').forEach(r => r.onchange = () => { $('fitHint').textContent = fitHints[radio('fit')]; $('orientBox').style.display = radio('fit') === 'card' ? 'none' : ''; });
$('fitHint').textContent = fitHints.fill;
// The focus ring of the segmented options: :focus-visible, plus .kbd while they are used with
// the keyboard, because WebKit doesn't count the focus an arrow key moves as :focus-visible.
document.querySelectorAll('.seg').forEach(seg => {
  seg.addEventListener('keydown', () => seg.classList.add('kbd'));
  seg.addEventListener('pointerdown', () => seg.classList.remove('kbd'));
  seg.addEventListener('focusout', e => { if (!seg.contains(e.relatedTarget)) seg.classList.remove('kbd'); });
});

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
    // A new version offers itself once installed. It is an update only if a version was
    // already active when it appeared: on the first install there is none. (Checking for a
    // controller instead races with clients.claim(), which in WebKit can run before the
    // 'installed' event reaches this page.)
    const track = w => { if (!w) return; const update = !!reg.active; w.addEventListener('statechange', () => { if (w.state === 'installed' && update) offer(w); }); };
    if (reg.waiting && reg.active) offer(reg.waiting); // installed on an earlier visit
    track(reg.installing); // already installing when this page registered
    reg.addEventListener('updatefound', () => track(reg.installing));
    // a home-screen app is often resumed rather than reloaded: look for a new version then too
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(e => console.warn('service worker not registered:', e));
  // reload only when a new version takes over, not on the very first install
  const hadController = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}

/* ---------- iOS: a one-time "Share, then Add to Home Screen" hint ---------- */
// iOS has no install prompt. navigator.standalone exists only in Apple's browsers and is true in
// the home-screen app; touch points tell an iPhone or iPad from a Mac. localStorage keeps only
// the fact that the hint was dismissed, never anything about documents.
{
  const KEY = 'scan-a4-ios-hint-dismissed';
  let dismissed = false;
  try { dismissed = localStorage.getItem(KEY) === '1'; } catch { /* storage blocked: show it, remember nothing */ }
  const appleTouch = 'standalone' in navigator && navigator.maxTouchPoints > 1;
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (appleTouch && !installed && !dismissed) {
    $('iosHint').hidden = false;
    $('iosHintOk').onclick = () => {
      $('iosHint').hidden = true;
      try { localStorage.setItem(KEY, '1'); } catch { /* storage blocked */ }
    };
  }
}
