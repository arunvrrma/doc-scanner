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

Run it with `cd tests && PERF_RUNS=5 npx playwright test --project=perf`. Since M2 it also
measures the base commit's app (`PERF_BASE`, default `origin/main`) run for run on the
same machine, and fails if peak renderer memory is above 300 MB or the time is more than
20% above the base's. CI runs it as the `perf (chromium)` job, against the pull request's
base. The numbers are written to `tests/.out/perf-chromium.json`.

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

## M2: worker pipeline, 2026-12-08

Same machine, browser and method as the baseline. 5 runs per scenario, each alternating
with a run of the baseline app (4900f22).

| Scenario | Result | Time (add + scan) | Baseline in the same session | Peak renderer | Peak GPU |
|---|---|---|---|---|---|
| Defaults: Aadhaar preset, black & white, PDF | 971 KB, 300 DPI, 1-bit | 7.61 s (1.03 + 6.60) | 7.05 s | 263 MB | 74 MB |
| Aadhaar preset, colour, PDF | 1.90 MB, 200 DPI, JPEG quality 54% | 11.74 s (1.03 + 10.72) | 21.52 s | 260 MB | 74 MB |

- Both scenarios give the same file size, DPI and JPEG quality as the baseline.
- Peak renderer memory falls from 1081–1469 MB (baseline runs in the same session) to
  257–263 MB. The GPU process is
  unchanged, so no memory moved there.
- Black & white takes 8% longer, within the 20% allowed. Each photo is now decoded twice:
  once when added (corners and thumbnail) and once when rendered.
- Colour is 45% faster. The quality search now renders only the first page at each DPI,
  not all ten.
- About 112 MB of the peak is the idle page. One 300 DPI page in flight adds the rest:
  the decoded photo, the warped page and its enhancement buffers.
