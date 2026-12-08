// Minimal static file server for the tests. The app is plain files, so this stands in for
// GitHub Pages. Used by playwright.config.js (as the webServer) and by the update test,
// which serves a temporary copy of the app so it can change sw.js without touching the repo.
//
//   node helpers/server.js <dir> <port>
const http = require('http');
const fs = require('fs');
const path = require('path');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function serve(dir, port = 0) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise(r => server.close(r)),
  })));
}

/** Copies the app (sw.js and its FILES) into dir and serves the copy, which a test may change. */
function serveCopy(dir) {
  const { readSw } = require('./sw');
  const root = path.join(__dirname, '..', '..');
  for (const f of ['sw.js', ...readSw().files.filter(f => f !== './')]) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(root, f), path.join(dir, f));
  }
  return serve(dir);
}

module.exports = { serve, serveCopy };

if (require.main === module) {
  serve(process.argv[2], Number(process.argv[3])).then(s => console.log('serving', process.argv[2], 'at', s.url));
}
