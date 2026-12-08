// Reads VERSION and FILES out of sw.js, for the tests and for check-sw.js.
const fs = require('fs');
const path = require('path');

const SW = path.join(__dirname, '..', '..', 'sw.js');

/** {version, files} from the text of a sw.js. */
function parseSw(text) {
  const v = text.match(/^const VERSION = '([^']+)';$/m);
  const f = text.match(/^const FILES = (\[.*\]);$/m);
  if (!v || !f) throw new Error('sw.js must have "const VERSION = \'…\';" and "const FILES = [ … ];" lines');
  return { version: v[1], files: JSON.parse(f[1]) };
}

const readSw = () => parseSw(fs.readFileSync(SW, 'utf8'));

module.exports = { parseSw, readSw };
