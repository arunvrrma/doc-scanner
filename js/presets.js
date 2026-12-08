// Upload presets. max and min are in KB; byteLimits applies max as 1000-byte KB and min as
// 1024-byte KB, so a file passes on portals that count either way.
// file: the first part of the output file name, <file>-<YYYY-MM-DD>[-n].<ext>.
// source: where a portal's limit comes from, shown as a link the user may open; the app
// itself never fetches it. checked: when the limit was last checked against that source.
export const CHECKED = 'December 2026';
export const PRESETS = [
  { id:'aadhaar',  file:'aadhaar', label:'Aadhaar update (under 2 MB)', max:2000, dpi:300,
    hint:'myAadhaar document update accepts JPEG, PNG or PDF under 2 MB.',
    source:{ name:'UIDAI FAQ', url:'https://uidai.gov.in/images/doc_update/en/Commonly_Asked_Questions.pdf' }, checked:CHECKED },
  { id:'passport', file:'passport', label:'Passport Seva (PDF, under 1 MB)', max:1000, dpi:200, fmt:'pdf',
    hint:'Passport portal takes PDF only, and all your documents together must stay under 1 MB. Uploading several? Pick "Under 300 KB" or smaller.',
    source:{ name:'Applicant portal SOP', url:'https://www.eoiprague.gov.in/content/SOP_applicant_portal.docx.pdf' }, checked:CHECKED },
  { id:'nta',      file:'nta', label:'NTA exams, NEET/JEE certificate (PDF, 50–300 KB)', min:50, max:300, dpi:200, fmt:'pdf',
    hint:'NTA certificates must be a PDF between 50 and 300 KB. Small files are padded up to the minimum.',
    source:{ name:'NEET UG 2026 documents', url:'https://www.pw.live/news/neet-ug-2026-registration-documents-required-size-format-nta' }, checked:CHECKED },
  { id:'k500',     file:'under-500kb', label:'Under 500 KB', max:500, dpi:200 },
  { id:'k300',     file:'under-300kb', label:'Under 300 KB', max:300, dpi:200 },
  { id:'k200',     file:'under-200kb', label:'Under 200 KB', max:200, dpi:150 },
  { id:'k100',     file:'under-100kb', label:'Under 100 KB', max:100, dpi:150 },
  { id:'k50',      file:'under-50kb',  label:'Under 50 KB',  max:50,  dpi:120 },
  { id:'best',     file:'best-quality', label:'Best quality (300 DPI, no size limit)', dpi:300, q:0.92 },
  { id:'custom',   file:'custom-size', label:'Custom size range…', dpi:200 },
];

/**
 * Byte limits for a preset. Portals differ on 1000 vs 1024: be strict on both ends, and keep
 * a small margin. custom = {min, max} in KB, used by the custom preset.
 */
export function byteLimits(preset, custom) {
  let minKB = preset.min || 0, maxKB = preset.max || 0;
  if (preset.id === 'custom') { minKB = +custom.min || 0; maxKB = +custom.max || 0; }
  return { maxB: maxKB ? maxKB * 1000 - 1500 : Infinity, minB: minKB ? minKB * 1024 + 1500 : 0 };
}

/** yyyy-mm-dd in the device's own time zone (not UTC: a morning scan in India is still today). */
export function localDate(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The suggested name, without extension: <preset>-<YYYY-MM-DD>. */
export const defaultStem = (preset, d) => `${preset.file || 'scan'}-${localDate(d)}`;

/**
 * Turns what the user typed into a safe file name stem: no path separators, no characters
 * that Windows, Android or iOS reject, no leading or trailing dots or dashes, and no repeated
 * extension.
 * Returns '' when nothing usable is left, so the caller can fall back to the default.
 */
export function cleanStem(text, ext) {
  let s = String(text).normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, '-')
    .replace(/\s+/g, ' ').trim();
  const exts = ext === 'jpg' ? ['jpg', 'jpeg'] : [ext];
  for (const e of exts) if (s.toLowerCase().endsWith('.' + e)) s = s.slice(0, -e.length - 1);
  return s.slice(0, 100).replace(/^[.\s-]+|[.\s-]+$/g, '');
}

/** File names for n output files: stem.ext, or stem-1.ext … stem-n.ext. */
export const fileNames = (stem, ext, n) =>
  Array.from({ length: n }, (_, i) => `${stem}${n > 1 ? '-' + (i + 1) : ''}.${ext}`);
