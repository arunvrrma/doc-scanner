// Encoders, in the pipeline worker: JPEG with the DPI stamped in, 1-bit deflated bitmaps,
// JPEG padding, the output files and their previews. The canvas encoders write no EXIF, so
// nothing from the source photo reaches the output.
import { px } from './geometry.js';
import { buildPdf, pdfSize } from './pdf.js';

/** True when this browser can deflate, so B&W PDF pages can be 1-bit lossless. */
export const canDeflate = () => 'CompressionStream' in globalThis;

/**
 * Frees pixels now rather than at the next garbage collection: an OffscreenCanvas, an
 * ImageBitmap, an ImageData or a typed array.
 */
export function free(x) {
  if (!x) return;
  if (typeof x.getContext === 'function') { x.width = x.height = 0; return; }
  if (typeof x.close === 'function') { x.close(); return; }
  try { (x.data || x).buffer.transfer?.(0); } catch { /* not detachable here: the GC frees it */ }
}

export async function jpegBytes(c, q, dpi) {
  const b = new Uint8Array(await (await c.convertToBlob({ type:'image/jpeg', quality:q })).arrayBuffer());
  // stamp DPI into the JFIF header so portals that check it see the real value
  if (dpi && b[2] === 0xFF && b[3] === 0xE0 && b[6] === 0x4A && b[7] === 0x46 && b[8] === 0x49 && b[9] === 0x46) {
    b[13] = 1; b[14] = dpi >> 8; b[15] = dpi & 255; b[16] = dpi >> 8; b[17] = dpi & 255;
  }
  return b;
}

const viaStream = async (u8, stream) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());

/** 1 bit per pixel, 1 = white, deflated. */
async function bilevelBytes(img) {
  const { width:w, height:h, data:d } = img, rb = (w + 7) >> 3;
  const bits = new Uint8Array(rb * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y*w+x)*4] > 127) bits[y*rb + (x >> 3)] |= 0x80 >> (x & 7);
  return viaStream(bits, new CompressionStream('deflate'));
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

/**
 * Renders one sheet at a DPI and holds just what encoding it needs, so it can be encoded at
 * several JPEG qualities: a canvas per item (PDF), one canvas for the sheet (JPG), or the
 * finished 1-bit data (B&W PDF). render(item, dpi) returns the item's ImageData.
 * Returns {encode(q), close()}. encode gives {items:[{kind, w, h, data}]} (PDF) or {jpeg} (JPG).
 */
export async function prepareSheet(sh, dpi, fmt, bits, render) {
  if (fmt === 'pdf') {
    const items = [];
    try {
      for (const it of sh.items) {
        const img = await render(it, dpi), w = img.width, h = img.height;
        if (bits) items.push({ kind:'bits', w, h, data: await bilevelBytes(img) });
        else { const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(img, 0, 0); items.push({ kind:'jpeg', w, h, canvas:c }); }
        free(img);
      }
    } catch (e) { items.forEach(it => free(it.canvas)); throw e; }
    return {
      async encode(q) {
        const out = [];
        for (const it of items) out.push(it.kind === 'bits' ? it : { kind:'jpeg', w:it.w, h:it.h, data: await jpegBytes(it.canvas, q) });
        return { items:out };
      },
      close() { items.forEach(it => free(it.canvas)); },
    };
  }
  const c = new OffscreenCanvas(px(sh.W, dpi), px(sh.H, dpi));
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  try {
    for (const it of sh.items) {
      const img = await render(it, dpi);
      x.putImageData(img, Math.round(it.x / 25.4 * dpi), Math.round(it.y / 25.4 * dpi));
      free(img);
    }
  } catch (e) { free(c); throw e; }
  return { encode: async q => ({ jpeg: await jpegBytes(c, q, dpi) }), close: () => free(c) };
}

const withEnc = (sheets, encs) => sheets.map((sh, i) => ({ ...sh, items: sh.items.map((it, k) => ({ ...it, enc: encs[i].items[k] })) }));

/** The output files from encoded sheets: one PDF, or one JPG per sheet. Returns [{blob, ext}]. */
export function assemble(sheets, encs, fmt, padTo = 0) {
  if (fmt === 'pdf') return [{ blob: buildPdf(withEnc(sheets, encs), padTo), ext:'pdf' }];
  return encs.map(e => ({ blob: new Blob([padTo ? padJpeg(e.jpeg, padTo) : e.jpeg], { type:'image/jpeg' }), ext:'jpg' }));
}

/** Size of the largest output file, unpadded, without assembling it. */
export const outputSize = (sheets, encs, fmt) => (fmt === 'pdf' ? pdfSize(withEnc(sheets, encs)) : Math.max(...encs.map(e => e.jpeg.length)));

/** Bytes of image data in one encoded sheet. */
export const dataBytes = e => (e.jpeg ? e.jpeg.length : e.items.reduce((a, it) => a + it.data.length, 0));

/** A w × h grey bitmap from 1-bit data, each pixel the average of the bits it covers. */
async function bitsBitmap(e, w, h) {
  const bits = await viaStream(e.data, new DecompressionStream('deflate'));
  const rb = (e.w + 7) >> 3, sum = new Uint32Array(w * h), cnt = new Uint32Array(w * h);
  const xs = new Uint32Array(e.w); for (let x = 0; x < e.w; x++) xs[x] = Math.min(w - 1, (x * w / e.w) | 0);
  for (let y = 0; y < e.h; y++) {
    const o = Math.min(h - 1, (y * h / e.h) | 0) * w, r = y * rb;
    for (let x = 0; x < e.w; x++) { const i = o + xs[x]; cnt[i]++; if (bits[r + (x >> 3)] & (0x80 >> (x & 7))) sum[i]++; }
  }
  const img = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) { const v = cnt[i] ? Math.round(255 * sum[i] / cnt[i]) : 255; img.data[i*4] = img.data[i*4+1] = img.data[i*4+2] = v; img.data[i*4+3] = 255; }
  return createImageBitmap(img);
}

const decodeSmall = (bytes, w, h) => createImageBitmap(new Blob([bytes], { type:'image/jpeg' }), { resizeWidth:w, resizeHeight:h, resizeQuality:'high' });

/** Small JPEG previews, one per sheet, decoded from the encoded output. */
export async function previews(sheets, encs, fmt, width = 520) {
  const out = [];
  for (let i = 0; i < sheets.length; i++) {
    const sh = sheets[i], e = encs[i], s = width / sh.W;
    const c = new OffscreenCanvas(width, Math.round(sh.H * s)), x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    if (fmt === 'jpg') { const b = await decodeSmall(e.jpeg, c.width, c.height); x.drawImage(b, 0, 0); b.close(); }
    else {
      for (let k = 0; k < sh.items.length; k++) {
        const it = sh.items[k], en = e.items[k], w = Math.max(1, Math.round(it.w * s)), h = Math.max(1, Math.round(it.h * s));
        const b = en.kind === 'jpeg' ? await decodeSmall(en.data, w, h) : await bitsBitmap(en, w, h);
        x.drawImage(b, Math.round(it.x * s), Math.round(it.y * s)); b.close();
      }
    }
    out.push(await c.convertToBlob({ type:'image/jpeg', quality:0.85 }));
    free(c);
  }
  return out;
}
