// Encoders: JPEG with the DPI stamped in, 1-bit deflated bitmaps, and JPEG padding.
// The canvas encoders write no EXIF, so nothing from the source photo reaches the output.
import { px } from './geometry.js';
import { buildPdf } from './pdf.js';

const toBlob = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));

/** True when this browser can deflate, so B&W PDF pages can be 1-bit lossless. */
export const canDeflate = () => 'CompressionStream' in globalThis;

export async function jpegBytes(c, q, dpi) {
  const b = new Uint8Array(await (await toBlob(c, q)).arrayBuffer());
  // stamp DPI into the JFIF header so portals that check it see the real value
  if (dpi && b[2] === 0xFF && b[3] === 0xE0 && b[6] === 0x4A && b[7] === 0x46 && b[8] === 0x49 && b[9] === 0x46) {
    b[13] = 1; b[14] = dpi >> 8; b[15] = dpi & 255; b[16] = dpi >> 8; b[17] = dpi & 255;
  }
  return b;
}

async function deflate(u8) {
  const s = new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** 1 bit per pixel, 1 = white, deflated. */
async function bilevelBytes(c) {
  const { width:w, height:h } = c, d = c.getContext('2d').getImageData(0, 0, w, h).data, rb = (w + 7) >> 3;
  const bits = new Uint8Array(rb * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y*w+x)*4] > 127) bits[y*rb + (x >> 3)] |= 0x80 >> (x & 7);
  return deflate(bits);
}

/** Pads a JPEG to target bytes with COM segments after SOI. */
export function padJpeg(b, target) {
  if (b.length >= target) return b;
  const segs = []; let need = target - b.length;
  while (need > 0) { const L = Math.min(65535, Math.max(3, need - 2)); const s = new Uint8Array(L + 2); s[0] = 0xFF; s[1] = 0xFE; s[2] = L >> 8; s[3] = L & 255; s.fill(0x20, 4); segs.push(s); need -= L + 2; }
  const out = new Uint8Array(b.length + segs.reduce((a, s) => a + s.length, 0));
  out.set(b.subarray(0, 2), 0); let o = 2; for (const s of segs) { out.set(s, o); o += s.length; } out.set(b.subarray(2), o);
  return out;
}

/** Encodes rendered sheets as output files: one PDF, or one JPG per sheet. Returns [{blob, ext}]. */
export async function encodeFiles(rendered, fmt, look, q, dpi, padTo) {
  if (fmt === 'pdf') {
    const useBits = look === 'bw' && canDeflate();
    for (const sh of rendered) for (const it of sh.items) {
      const c = it.canvas;
      it.enc = useBits ? { kind:'bits', w:c.width, h:c.height, data: await bilevelBytes(c) }
                       : { kind:'jpeg', w:c.width, h:c.height, data: await jpegBytes(c, q) };
    }
    return [{ blob: buildPdf(rendered, padTo), ext:'pdf' }];
  }
  const files = [];
  for (const sh of rendered) {
    const c = document.createElement('canvas'); c.width = px(sh.W, dpi); c.height = px(sh.H, dpi);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    for (const it of sh.items) x.drawImage(it.canvas, Math.round(it.x / 25.4 * dpi), Math.round(it.y / 25.4 * dpi));
    let b = await jpegBytes(c, q, dpi); if (padTo) b = padJpeg(b, padTo);
    files.push({ blob: new Blob([b], { type:'image/jpeg' }), ext:'jpg' });
  }
  return files;
}
