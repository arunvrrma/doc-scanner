// CI check for the size budget: the app shell is at most 100 KB gzipped.
//
//   node check-size.js
//
// The app shell is everything a first visit downloads and the service worker precaches:
// every file in sw.js FILES ("./" is index.html, counted once), the icons and the manifest
// included because they are in FILES, plus sw.js itself. Each file is gzipped on its own at
// zlib's default level, as a web server would send it. 1 KB = 1000 bytes.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { readSw } = require('./helpers/sw');

const BUDGET = 100 * 1000;
const ROOT = path.join(__dirname, '..');

const files = [...new Set(readSw().files.map(f => (f === './' ? 'index.html' : f)).concat('sw.js'))];
let raw = 0, gz = 0;
const missing = [];
const rows = [];
for (const f of files) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) { missing.push(f); continue; }
  const buf = fs.readFileSync(p);
  const z = zlib.gzipSync(buf).length;
  raw += buf.length; gz += z;
  rows.push([z, buf.length, f]);
}
rows.sort((a, b) => b[0] - a[0]);
for (const [z, r, f] of rows) console.log(`${String(z).padStart(8)} ${String(r).padStart(8)}  ${f}`);
console.log(`${String(gz).padStart(8)} ${String(raw).padStart(8)}  total of ${rows.length} files (gzipped, raw bytes)`);

const kb = n => (n / 1000).toFixed(1) + ' KB';
if (missing.length) {
  console.error(`✗ sw.js FILES lists files that do not exist: ${missing.join(', ')}`);
  process.exit(1);
}
if (gz > BUDGET) {
  console.error(`✗ the app shell is ${kb(gz)} gzipped, over the ${kb(BUDGET)} budget`);
  process.exit(1);
}
console.log(`app shell: ${kb(gz)} gzipped (${kb(raw)} raw), within the ${kb(BUDGET)} budget`);
