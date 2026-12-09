// Copies only the app files into a new directory, for the Pages deploy
// (.github/workflows/pages.yml). The list comes from sw.js: every file in FILES ("./" is
// index.html) plus sw.js itself. Nothing else is published: no tests, docs, tools or
// dotfiles. Fails if a listed file is missing, is not a plain file, or points outside the
// repository.
//
//   node stage-site.js <new or empty directory>
const fs = require('fs');
const path = require('path');
const { readSw } = require('./helpers/sw');

const ROOT = path.join(__dirname, '..');
const out = process.argv[2];
const fail = m => { console.error('✗ ' + m); process.exit(1); };

if (!out) fail('usage: node stage-site.js <new or empty directory>');
if (fs.existsSync(out) && fs.readdirSync(out).length) fail(`${out} is not empty`);

const files = [...new Set(readSw().files.filter(f => f !== './').concat('sw.js'))];
if (!files.includes('index.html')) fail('sw.js FILES does not list index.html');

const problems = [];
for (const f of files) {
  if (path.isAbsolute(f) || f.split('/').some(s => s === '..' || s === '' || s.startsWith('.'))) { problems.push(`${f}: not a plain relative path`); continue; }
  const src = path.join(ROOT, f);
  let st = null;
  try { st = fs.lstatSync(src); } catch { /* missing */ }
  if (!st) problems.push(`${f}: listed in sw.js FILES but missing`);
  else if (!st.isFile()) problems.push(`${f}: not a regular file`);
}
if (problems.length) fail('cannot stage the site:\n    ' + problems.join('\n    '));

for (const f of files) {
  const dest = path.join(out, f);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(ROOT, f), dest);
  console.log('  ' + f);
}
console.log(`staged ${files.length} files into ${out}`);
