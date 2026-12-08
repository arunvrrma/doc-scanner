// Merges the facts the golden tests last wrote to .out/golden-<browser>/ into
// golden/<browser>.json. Run it only after an intended change, and say why in the commit.
//
//   node golden/record.js <browser> [--print]
//
// --print writes the merged file to stdout instead, which is how CI shows the values for a
// browser that can't run locally (WebKit).
const fs = require('fs');
const path = require('path');

const browser = process.argv[2];
if (!browser || browser.startsWith('-')) { console.error('usage: node golden/record.js <browser> [--print]'); process.exit(2); }
const print = process.argv.includes('--print');
const dir = path.join(__dirname, '..', '.out', `golden-${browser}`);
const out = {};
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
  out[f.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
}
const n = Object.keys(out).length;
if (!n) { console.error(`no golden facts in ${dir}`); process.exit(1); }
// One line per case, so a re-recording shows up as a readable diff.
const body = Object.entries(out).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
const text = `{\n${body}\n}\n`;
if (print) {
  process.stdout.write(`----- golden/${browser}.json -----\n${text}----- end -----\n`);
} else {
  fs.writeFileSync(path.join(__dirname, `${browser}.json`), text);
  console.log(`recorded ${n} cases for ${browser}`);
}
