// Ten-page scan: wall time and peak memory of the renderer process (Chromium on Linux).
//
// Each run starts a fresh Chromium, adds ten 12 MP photos, presses Create scan and waits
// for the result. Peak memory is the high-water mark of resident memory (VmHWM in
// /proc/<pid>/status) of every renderer process, which includes the page's workers. The GPU
// process is reported too, so pixel memory moved there can't hide.
//
// The numbers go to .out/perf-chromium.json. docs/perf.md records them per milestone.
const { test, expect, chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { fx, OUT } = require('../helpers/app');

test.skip(({ browserName }) => browserName !== 'chromium', 'reads Chromium process memory');
test.skip(() => !fs.existsSync('/proc/self/status'), 'needs Linux /proc');

const RUNS = Number(process.env.PERF_RUNS || 3);
const PHOTOS = Array.from({ length: 10 }, (_, i) => fx(i % 2 ? 'page2' : 'page1'));
const SCENARIOS = [
  { name: 'bw', label: 'defaults: Aadhaar preset, black & white, PDF', look: 'bw' },
  { name: 'colour', label: 'Aadhaar preset, colour, PDF', look: 'colour' },
];

const mb = kb => Math.round(kb / 1024);
const vmHwmKb = pid => {
  try { return Number(fs.readFileSync(`/proc/${pid}/status`, 'utf8').match(/^VmHWM:\s+(\d+) kB/m)[1]); }
  catch { return 0; } // the process has gone
};

/** One fresh-browser run against the app at url. */
async function measure(url, look, launchOptions) {
  const browser = await chromium.launch({ ...launchOptions, headless: true });
  try {
    const cdp = await browser.newBrowserCDPSession();
    const page = await browser.newPage({ viewport: { width: 412, height: 900 } });
    await page.goto(url);
    await page.click(`label:has(input[name=look][value=${look}])`);

    const t0 = Date.now();
    await page.setInputFiles('#file', PHOTOS);
    await page.waitForFunction(n => document.querySelectorAll('#pages .page').length === n && !document.getElementById('busy').classList.contains('on'), PHOTOS.length, { timeout: 300_000 });
    const t1 = Date.now();
    await page.click('#go');
    await page.waitForFunction(() => !document.getElementById('result').hidden && document.querySelector('#resFiles a') && !document.getElementById('busy').classList.contains('on'), null, { timeout: 600_000 });
    const t2 = Date.now();
    const info = (await page.textContent('#resInfo')).trim();

    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    const peak = type => Math.max(0, ...processInfo.filter(p => p.type === type).map(p => vmHwmKb(p.id)));
    return { addMs: t1 - t0, scanMs: t2 - t1, totalMs: t2 - t0, rendererMB: mb(peak('renderer')), gpuMB: mb(peak('GPU')), info };
  } finally {
    await browser.close();
  }
}

const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

for (const sc of SCENARIOS) {
  test(`perf: 10 pages, ${sc.label}`, async ({ baseURL }, info) => {
    test.setTimeout(RUNS * 600_000);
    const runs = [];
    for (let i = 0; i < RUNS; i++) runs.push(await measure(baseURL, sc.look, info.project.use.launchOptions));
    const summary = {
      scenario: sc.label,
      runs: runs.length,
      totalMs: median(runs.map(r => r.totalMs)),
      addMs: median(runs.map(r => r.addMs)),
      scanMs: median(runs.map(r => r.scanMs)),
      peakRendererMB: Math.max(...runs.map(r => r.rendererMB)),
      peakGpuMB: Math.max(...runs.map(r => r.gpuMB)),
      result: runs[0].info,
      each: runs.map(({ info: _, ...r }) => r),
    };
    console.log(JSON.stringify(summary));
    fs.mkdirSync(OUT, { recursive: true });
    const file = path.join(OUT, 'perf-chromium.json');
    const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    all[sc.name] = summary;
    fs.writeFileSync(file, JSON.stringify(all, null, 2) + '\n');
    expect(summary.peakRendererMB).toBeGreaterThan(0);
  });
}
