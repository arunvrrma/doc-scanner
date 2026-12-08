// A minimal PDF 1.4 writer: one image XObject per item, no Info dictionary, no metadata.
import { MM_PT } from './geometry.js';

/**
 * sheets: [{W, H (mm), items:[{x, y, w, h (mm), enc:{kind:'jpeg'|'bits', w, h, data}}]}].
 * padTo: pad with PDF comment lines up to this many bytes (a portal's minimum size).
 */
export const buildPdf = (sheets, padTo = 0) => new Blob(pdfParts(sheets, padTo), { type:'application/pdf' });

/** Size in bytes of the PDF buildPdf would make, without making it. */
export const pdfSize = (sheets, padTo = 0) => pdfParts(sheets, padTo).reduce((a, b) => a + b.length, 0);

/** The PDF as a list of byte arrays. */
export function pdfParts(sheets, padTo = 0) {
  const enc = new TextEncoder(), parts = [], offs = []; let pos = 0;
  const push = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); pos += b.length; };
  push(new Uint8Array([0x25,0x50,0x44,0x46,0x2D,0x31,0x2E,0x34,0x0A,0x25,0xE2,0xE3,0xCF,0xD3,0x0A])); // %PDF-1.4 + binary marker
  let next = 3; const pageIds = [];
  const plan = sheets.map(sh => { const pid = next++, cid = next++; pageIds.push(pid); return { sh, pid, cid, imgs: sh.items.map(() => next++) }; });
  const obj = (id, s) => { offs[id] = pos; push(`${id} 0 obj\n${s}\nendobj\n`); };
  const stream = (id, dict, data) => { offs[id] = pos; push(`${id} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`); push(data); push('\nendstream\nendobj\n'); };
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pageIds.map(i => i + ' 0 R').join(' ')}] /Count ${pageIds.length} >>`);
  const f = v => v.toFixed(2);
  for (const { sh, pid, cid, imgs } of plan) {
    const Wp = sh.W * MM_PT, Hp = sh.H * MM_PT;
    const xo = imgs.map((id, k) => `/Im${k} ${id} 0 R`).join(' ');
    obj(pid, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(Wp)} ${f(Hp)}] /Resources << /XObject << ${xo} >> /ProcSet [/PDF /ImageB /ImageC] >> /Contents ${cid} 0 R >>`);
    const content = sh.items.map((it, k) => `q ${f(it.w*MM_PT)} 0 0 ${f(it.h*MM_PT)} ${f(it.x*MM_PT)} ${f((sh.H - it.y - it.h)*MM_PT)} cm /Im${k} Do Q`).join('\n');
    stream(cid, '', enc.encode(content));
    sh.items.forEach((it, k) => {
      const e = it.enc;
      const dict = e.kind === 'jpeg'
        ? `/Type /XObject /Subtype /Image /Width ${e.w} /Height ${e.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`
        : `/Type /XObject /Subtype /Image /Width ${e.w} /Height ${e.h} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode`;
      stream(imgs[k], dict, e.data);
    });
  }
  const tailLen = 60 + next * 20 + 120;
  if (padTo > pos + tailLen) { // pad with PDF comment lines to reach a portal's minimum size
    let need = padTo - pos - tailLen; const line = '%' + ' '.repeat(254) + '\n';
    while (need > 0) { const l = need >= 256 ? line : '%' + ' '.repeat(Math.max(0, need - 2)) + '\n'; push(l); need -= l.length; }
  }
  const xref = pos;
  let x = `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let i = 1; i < next; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size ${next} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return parts;
}
