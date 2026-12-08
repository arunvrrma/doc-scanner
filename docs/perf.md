# Performance measurements

`tests/specs/perf.spec.js` measures a 10-page scan in Chromium. Each run starts a fresh
browser, adds ten synthetic 12 MP photos (`page1` and `page2`, alternating), presses
Create scan and waits for the result.

- **Time** is from choosing the photos to the result being shown: adding photos plus
  creating the scan. The tables give the median of the runs.
- **Peak memory** is the highest resident-memory high-water mark (`VmHWM`) of the
  renderer processes, which include the page's workers. The tables give the highest value
  over the runs. The GPU process is listed too, so that pixel memory moved there would
  still show.

Run it with `cd tests && PERF_RUNS=5 npx playwright test specs/perf.spec.js --project=chromium`.
The numbers are written to `tests/.out/perf-chromium.json`.

## Baseline: `main` before M2 (commit 4900f22), 2026-12-08

Machine: laptop with a 12th-gen Intel Core i5 (8 threads) and 16 GB RAM, Linux.
Headless Chromium 159.0.8154.6 (Playwright 1.65.2). 5 runs per scenario.

| Scenario | Result | Time (add + scan) | Peak renderer | Peak GPU |
|---|---|---|---|---|
| Defaults: Aadhaar preset, black & white, PDF | 971 KB, 300 DPI, 1-bit | 6.98 s (0.90 + 6.03) | 1202 MB | 74 MB |
| Aadhaar preset, colour, PDF | 1.90 MB, 200 DPI, JPEG quality 54% | 21.62 s (0.90 + 20.69) | 1467 MB | 74 MB |

Runs ranged from 6.88 to 7.61 s and 1116 to 1202 MB (black & white), and from 21.44 to
22.64 s and 1173 to 1467 MB (colour). The colour scan is slow because the size search
renders all ten pages again at each step down the DPI ladder (300, 250, then 200 DPI).

M2's targets, from these numbers: peak renderer memory ≤ 300 MB in both scenarios, and
time no worse than baseline + 20%, which is ≤ 8.38 s for black & white and ≤ 25.94 s for colour.
