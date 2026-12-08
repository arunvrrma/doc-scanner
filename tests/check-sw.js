// CI check for the service worker's precache:
//  1. every app file is listed in sw.js FILES, and every FILES entry exists;
//  2. VERSION changes whenever any app file (sw.js included) changed since <base>.
//
//   node check-sw.js [<base commit>]     (default base: origin/main)
//
// App files are all tracked files except the ones below: anything new is an app file until
// it is listed here, so a forgotten file fails closed.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { parseSw } = require('./helpers/sw');

const ROOT = path.join(__dirname, '..');
const NOT_APP = [/^tests\//, /^docs\//, /^tools\//, /^\.github\//, /^\.gitignore$/, /^README\.md$/, /^LICENSE$/, /^CLAUDE\.md$/];
const isApp = p => !NOT_APP.some(re => re.test(p));
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const problems = [];
const sw = parseSw(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'));

// 1. FILES matches the app files
const appFiles = git('ls-files').split('\n').filter(Boolean).filter(isApp).filter(p => p !== 'sw.js');
const listed = new Set(sw.files);
for (const f of appFiles) if (!listed.has(f)) problems.push(`${f} is an app file but is not in sw.js FILES`);
for (const f of sw.files) {
  if (f === './') continue;
  if (!fs.existsSync(path.join(ROOT, f))) problems.push(`sw.js FILES lists ${f}, which does not exist`);
  else if (!appFiles.includes(f)) problems.push(`sw.js FILES lists ${f}, which is not a tracked app file`);
}
if (!listed.has('./') || !listed.has('index.html')) problems.push('sw.js FILES must list "./" and "index.html"');
if (sw.files.length !== listed.size) problems.push('sw.js FILES has duplicates');

// 2. VERSION changed if any app file changed
const base = process.argv[2] || 'origin/main';
let from = null;
if (/^0+$/.test(base)) console.log('no base commit (new branch): skipping the VERSION check');
else {
  try { from = git('merge-base', base, 'HEAD').trim(); } catch { problems.push(`cannot find base commit ${base}: fetch the full history`); }
}
if (from) {
  const changed = git('diff', '--name-only', '--no-renames', from).split('\n').filter(Boolean).filter(isApp);
  let before = null;
  try { before = parseSw(git('show', `${from}:sw.js`)).version; } catch { /* no sw.js at the base */ }
  if (changed.length && before !== null && before === sw.version) {
    problems.push(`app files changed since ${from.slice(0, 7)} but sw.js VERSION is still '${sw.version}':\n    ${changed.join('\n    ')}`);
  } else {
    console.log(`VERSION ${before ?? '(none)'} -> ${sw.version}; app files changed since ${from.slice(0, 7)}: ${changed.length}`);
  }
}

if (problems.length) {
  for (const p of problems) console.error('✗ ' + p);
  process.exit(1);
}
console.log(`sw.js FILES lists all ${appFiles.length} app files (+ "./")`);
