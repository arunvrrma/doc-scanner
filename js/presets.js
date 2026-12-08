// Upload presets. max and min are in KB; byteLimits applies max as 1000-byte KB and min as
// 1024-byte KB, so a file passes on portals that count either way.
export const PRESETS = [
  { id:'aadhaar',  label:'Aadhaar update (under 2 MB)', max:2000, dpi:300,
    hint:'myAadhaar document update accepts JPEG, PNG or PDF under 2 MB.' },
  { id:'passport', label:'Passport Seva (PDF, under 1 MB)', max:1000, dpi:200, fmt:'pdf',
    hint:'Passport portal takes PDF only, and all your documents together must stay under 1 MB. Uploading several? Pick "Under 300 KB" or smaller.' },
  { id:'nta',      label:'NTA exams, NEET/JEE certificate (PDF, 50–300 KB)', min:50, max:300, dpi:200, fmt:'pdf',
    hint:'NTA certificates must be a PDF between 50 and 300 KB. Small files are padded up to the minimum.' },
  { id:'k500',     label:'Under 500 KB', max:500, dpi:200 },
  { id:'k300',     label:'Under 300 KB', max:300, dpi:200 },
  { id:'k200',     label:'Under 200 KB', max:200, dpi:150 },
  { id:'k100',     label:'Under 100 KB', max:100, dpi:150 },
  { id:'k50',      label:'Under 50 KB',  max:50,  dpi:120 },
  { id:'best',     label:'Best quality (300 DPI, no size limit)', dpi:300, q:0.92 },
  { id:'custom',   label:'Custom size range…', dpi:200 },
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
