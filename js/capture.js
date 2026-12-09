// Camera viewfinder, torch and batch capture. Frames and photos stay on this device: each
// shot becomes a Blob that main.js adds to the page list like a chosen photo.
//
// The camera runs only while the viewfinder is open and the page is visible: the tracks are
// stopped when it closes, when the page is hidden (and restarted when it comes back), and on
// pagehide.
import { detectQuad } from './detect.js';
import { fullQuad } from './geometry.js';
import { cover } from './ui.js';

const OUTLINE_SIDE = 400;   // longest side of the frame the live outline is detected on
const OUTLINE_EVERY = 150;  // ms between outline detections (about 6 fps at most)
const PHOTO_TIMEOUT = 8000; // ms to wait for takePhoto() before using a video frame instead

const $ = id => document.getElementById(id);

let opts = null;      // {onDone(files), single, label} of the open viewfinder, else null
let stream = null, track = null, imageCapture = null;
let useFrames = false; // takePhoto() failed once: use video frames for the rest of the session
let stillSize;        // {imageWidth, imageHeight}: the camera's largest still, asked for with takePhoto()
let gen = 0;          // bumped on every start and stop, so a late getUserMedia is dropped
let shots = [];       // Files taken in this session
let timer = 0, small = null, opener = null, torchOn = false;

/** Explains why the camera could not start, by DOMException name. */
function explain(err) {
  switch (err && err.name) {
    case 'NotAllowedError': case 'SecurityError':
      return 'Camera access is blocked. To scan with the camera, allow it for this site in the browser settings and try again.';
    case 'NotFoundError': case 'OverconstrainedError':
      return 'No camera was found on this device.';
    case 'NotReadableError': case 'AbortError':
      return 'The camera could not start. Another app may be using it.';
    case 'Unsupported':
      return 'This browser cannot show the camera inside the app.';
    default:
      return 'The camera could not start.';
  }
}

/** Shows the explanation and the button for the file input that opens the camera app instead.
 *  The button takes the focus; the explanation is its description. */
function offerFileInput(err) {
  $('camHelpText').textContent = explain(err) + ' You can still take a photo with the camera app or choose one.';
  $('camHelp').hidden = false;
  $('camFileBtn').focus();
}

/**
 * Opens the viewfinder. onDone(files) gets the photos taken when it closes. With single, it
 * closes by itself after one photo (a retake); label is shown until a photo is taken.
 */
export function openCamera(o) {
  if (opts) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    offerFileInput({ name: 'Unsupported' });
    return;
  }
  opts = o; shots = []; useFrames = false; stillSize = undefined;
  opener = document.activeElement;
  $('camHelp').hidden = true;
  $('camera').hidden = false;
  cover('camera', true);
  count();
  $('camera').focus(); // the shutter takes focus once the camera is running
  start();
}

/** Closes the viewfinder, stops the camera and hands over the photos taken. */
export function closeCamera() {
  if (!opts) return;
  const { onDone } = opts, files = shots;
  stop();
  opts = null; shots = [];
  $('camera').hidden = true;
  cover('camera', false);
  camMsg('');
  if (opener && opener.focus) opener.focus();
  opener = null;
  onDone(files);
}

async function start() {
  stop();
  const my = ++gen;
  camMsg('Starting the camera…');
  let s;
  try {
    s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 } }, audio: false });
  } catch (err) {
    if (my !== gen) return;
    closeCamera(); // hands over any photos already taken
    offerFileInput(err);
    return;
  }
  if (my !== gen) { s.getTracks().forEach(t => t.stop()); return; } // closed or hidden meanwhile
  stream = s; track = s.getVideoTracks()[0];
  track.addEventListener('ended', () => { if (track && my === gen) { stop(); camMsg('The camera stopped. Close the camera and open it again.'); } });
  imageCapture = !useFrames && 'ImageCapture' in window ? new ImageCapture(track) : null;
  stillSize = undefined;
  const v = $('camVideo');
  v.srcObject = s;
  // Not awaited: play() can stay pending until the first frame (seen in WebKit), and the
  // shutter must not wait for it. The outline and the frame fallback wait for frames.
  v.play().catch(() => {});
  camMsg('');
  // the torch, only where the camera says it has one
  const caps = track.getCapabilities ? track.getCapabilities() : {};
  torchOn = false;
  // keep the document in focus as the phone moves, where the camera offers it
  if (caps.focusMode && caps.focusMode.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
  $('camTorch').hidden = !caps.torch;
  $('camTorch').setAttribute('aria-pressed', 'false');
  $('camShutter').disabled = false;
  const f = document.activeElement;
  if (f === $('camera') || f === document.body || !f) $('camShutter').focus();
  outline(my);
}

/** Stops the tracks, the outline loop and the video. Safe to call at any time. */
function stop() {
  gen++;
  clearTimeout(timer); timer = 0;
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null; track = null; imageCapture = null;
  const v = $('camVideo'); v.pause(); v.srcObject = null;
  if (small) { small.width = small.height = 0; small = null; }
  clearOutline();
  $('camTorch').hidden = true;
  $('camShutter').disabled = true;
}

const camMsg = m => { $('camMsg').textContent = m; $('camMsg').hidden = !m; };

function count() {
  const n = shots.length;
  $('camCount').textContent = n ? `${n} page${n > 1 ? 's' : ''} taken` : opts?.label || 'No pages yet';
}

/* ---------- live outline ---------- */
// detectQuad on a copy of the frame about OUTLINE_SIDE px long, drawn over the video.
function outline(my) {
  if (my !== gen) return;
  const v = $('camVideo');
  if (v.videoWidth && v.readyState >= 2) {
    const s = OUTLINE_SIDE / Math.max(v.videoWidth, v.videoHeight);
    const w = Math.round(v.videoWidth * s), h = Math.round(v.videoHeight * s);
    if (!small || small.width !== w || small.height !== h) small = new OffscreenCanvas(w, h);
    small.getContext('2d').drawImage(v, 0, 0, w, h);
    const q = detectQuad(small);
    drawOutline(found(q, w, h) ? q.map(([x, y]) => [x / w, y / h]) : null);
  }
  timer = setTimeout(() => outline(my), OUTLINE_EVERY);
}

// detectQuad returns the whole-frame quad when it finds no document
const found = (q, w, h) => fullQuad({ width: w, height: h }).some((p, k) => p[0] !== q[k][0] || p[1] !== q[k][1]);

/** Draws quad (in 0..1 of the frame) over the video, which is letterboxed (object-fit: contain). */
function drawOutline(q) {
  const c = $('camOutline'), v = $('camVideo');
  const W = c.clientWidth, H = c.clientHeight;
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const x = c.getContext('2d');
  x.clearRect(0, 0, W, H);
  if (!q || !v.videoWidth) return;
  const s = Math.min(W / v.videoWidth, H / v.videoHeight);
  const dw = v.videoWidth * s, dh = v.videoHeight * s, ox = (W - dw) / 2, oy = (H - dh) / 2;
  x.fillStyle = 'rgba(31,111,235,.18)'; x.strokeStyle = '#4c9aff'; x.lineWidth = 3;
  x.beginPath(); q.forEach(([a, b], k) => k ? x.lineTo(ox + a * dw, oy + b * dh) : x.moveTo(ox + a * dw, oy + b * dh));
  x.closePath(); x.fill(); x.stroke();
}
function clearOutline() { const c = $('camOutline'); c.getContext('2d').clearRect(0, 0, c.width, c.height); }

/* ---------- taking a photo ---------- */
// ImageCapture.takePhoto() gives a still from the sensor, not a video frame (Chrome and Edge
// 60+, Safari 18.4+). Without settings, phones often return a smaller default size, so the
// largest size the camera reports is asked for. If that fails, plain takePhoto() is tried;
// if that fails or hangs too, a full video frame is encoded as JPEG. Either way the result is
// a Blob; nothing full-size is kept here.
async function largestStill() {
  try {
    const c = await imageCapture.getPhotoCapabilities();
    const w = c.imageWidth && c.imageWidth.max, h = c.imageHeight && c.imageHeight.max;
    return w && h ? { imageWidth: w, imageHeight: h } : null;
  } catch { return null; }
}
const timeout = ms => new Promise((_, rej) => setTimeout(() => rej(new Error('takePhoto timed out')), ms));
async function still() {
  if (stillSize === undefined) stillSize = await Promise.race([largestStill(), timeout(PHOTO_TIMEOUT).catch(() => null)]);
  if (stillSize) {
    try {
      const blob = await Promise.race([imageCapture.takePhoto(stillSize), timeout(PHOTO_TIMEOUT)]);
      if (blob && blob.size && /^image\//.test(blob.type)) return blob;
    } catch { stillSize = null; } // this camera refuses the size: plain takePhoto() below
  }
  return Promise.race([imageCapture.takePhoto(), timeout(PHOTO_TIMEOUT)]);
}
async function grab() {
  if (imageCapture && !useFrames) {
    try {
      const blob = await still();
      if (blob && blob.size && /^image\//.test(blob.type)) return blob;
    } catch { /* fall through to a video frame */ }
    useFrames = true;
  }
  return frame();
}

/** "4032 × 3024 px" for a photo just taken, or '' if it can't be read. */
async function sizeOf(blob) {
  try { const b = await createImageBitmap(blob); const t = `${b.width} × ${b.height} px`; b.close(); return t; } catch { return ''; }
}

async function frame() {
  const v = $('camVideo');
  if (v.readyState < 2 || !v.videoWidth) { // just opened: wait for the first frame
    await new Promise(res => { v.addEventListener('loadeddata', res, { once: true }); setTimeout(res, 3000); });
    if (v.readyState < 2 || !v.videoWidth) throw new Error('no video frame yet');
  }
  const c = new OffscreenCanvas(v.videoWidth, v.videoHeight);
  c.getContext('2d').drawImage(v, 0, 0);
  try { return await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 }); }
  finally { c.width = c.height = 0; }
}

async function shoot() {
  if (!track || $('camShutter').disabled) return;
  const my = gen;
  $('camShutter').disabled = true;
  camMsg('Hold still…');
  try {
    const blob = await grab();
    if (!opts) return;
    const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
    shots.push(new File([blob], `camera-page-${shots.length + 1}.${ext}`, { type: blob.type || 'image/jpeg' }));
    if (opts.single) { closeCamera(); return; }
    count();
    camMsg('');
    const n = shots.length; // say how big the photo is, so a weak camera shows up at once
    sizeOf(blob).then(t => {
      if (!t || !opts || $('camMsg').textContent) return;
      camMsg(`Photo ${n}: ${t}`);
      setTimeout(() => { if ($('camMsg').textContent.startsWith(`Photo ${n}:`)) camMsg(''); }, 3000);
    });
    const view = $('camView'); view.classList.remove('flash'); void view.offsetWidth; view.classList.add('flash');
  } catch {
    if (opts) camMsg('That photo could not be taken. Try again.');
  } finally {
    if (my === gen && track) $('camShutter').disabled = false;
  }
}

async function toggleTorch() {
  if (!track) return;
  try {
    await track.applyConstraints({ advanced: [{ torch: !torchOn }] });
    torchOn = !torchOn;
    $('camTorch').setAttribute('aria-pressed', String(torchOn));
  } catch { camMsg('The torch could not be switched.'); }
}

/* ---------- wiring ---------- */
$('camShutter').addEventListener('click', shoot);
$('camDone').addEventListener('click', closeCamera);
$('camTorch').addEventListener('click', toggleTorch);
document.addEventListener('keydown', e => { if (opts && e.key === 'Escape') { e.preventDefault(); closeCamera(); } });
// never keep the camera on while the page can't be seen
document.addEventListener('visibilitychange', () => {
  if (!opts) return;
  if (document.visibilityState === 'hidden') { stop(); camMsg('Camera paused.'); }
  else start();
});
addEventListener('pagehide', () => { if (opts) stop(); });
addEventListener('pageshow', e => { if (opts && e.persisted && document.visibilityState === 'visible') start(); });
