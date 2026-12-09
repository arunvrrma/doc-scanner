# Edge-detection measurements

`tests/specs/detect.spec.js` is a benchmark of the automatic corner detection on synthetic
photos with known corners. Detection now runs on the finished full-quality photo (the phone's
own camera app is the main way to take photos), so its accuracy decides how much of a scan
the user has to fix by hand.

**What this measures, and what it does not.** The scenes are drawn by `tests/helpers/scenes.js`
(canvas, no extra tooling, fake data only): a page of made-up text bars or a fake ID card, in
perspective, on a made-up table, with the faults listed below. They measure the detector's
logic under controlled faults. They do **not** measure how it does on real documents, real
tables and real phone cameras. Real-world accuracy is unknown until the owner's own photos
have been tried (see "Owner to test" in `docs/milestones.md`).

## Method

- Each scene is drawn at the size the worker sees: a 2400 × 3200 photo (3200 × 2400 for the ID
  cards), the size `decode()` gives a 3200 px-long photo. The page is placed by a small 3D
  model (roll, pitch and yaw, camera 2.2 page-heights away), so the true corners (tl, tr,
  br, bl) are known exactly. Edges are soft (about 2 px), and every scene has sensor noise.
- **Corner error** is the largest distance between a detected corner and its true corner,
  as a fraction of the page's diagonal. Corners are compared after sorting both quads into
  tl, tr, br, bl, as the app does.
- **Acceptable** means every corner is within **2%** of the page diagonal (about 80 px on
  these photos; one handle's width in the editor). It is checked against the truth, whatever
  the detector says about itself.
- **Found** means the detector returned a quad other than the whole-frame fallback (for the
  new detector: `confident: true`). A scene marked *fallback* has no usable page (the page
  runs out of the frame, or there is none): there the right answer is the fallback, not a quad.
- Time is detection alone, on the 3200 px canvas, in headless Chromium on a laptop (12th-gen
  Intel Core i5, Linux). It is not a phone's time.

## The scenes

| Scene | What is in the photo | Right answer |
|---|---|---|
| `easy` | cream paper on a dark desk, mild tilt | corners |
| `low_contrast` | light paper on a light table (luminance differs by about 30) | corners |
| `very_low_contrast` | white paper on a pale table (luminance differs by about 15) | corners |
| `shade_gradient` | illumination falling from 100% to 40% across the page, plus vignetting | corners |
| `cast_shadow` | a hard-edged bar of shadow across the page and the desk | corners |
| `wood_clutter` | wood-grain table, a pen over the page edge, a coin, a second sheet, a phone | corners |
| `tiles_lines` | tiled table: straight grout lines run near and parallel to the page edges | corners |
| `rotated_35` | page turned 35 degrees in the frame, plus some tilt | corners |
| `strong_perspective` | camera tilted about 35 degrees from the page | corners |
| `finger_edge` | a thumb pressing on the middle of the left edge | corners |
| `finger_corner` | a thumb covering the bottom-right corner (that corner is hidden) | corners |
| `fills_frame` | the page fills the frame, about 3% of desk showing at the edges | corners |
| `partly_out` | the page runs out of the frame on the left and at the bottom | fallback |
| `id_card` | coloured ID card on a light table of similar brightness | corners |
| `id_card_dark` | the same ID card on a dark desk | corners |
| `jpeg_noise` | sensor noise, soft focus and JPEG quality 22 | corners |
| `low_contrast_shadow` | light paper on a light table, a light gradient and a soft shadow bar across both | corners |
| `noisy_low_contrast` | light paper on a light table, noisy, soft focus, JPEG quality 30 | corners |
| `yellow_pad_wood` | yellow legal pad on a wood table | corners |
| `dark_booklet` | a dark navy booklet on a light table (the page is darker than the table) | corners |
| `small_page_clutter` | a page filling half the frame, wood table, pen, coin, another sheet, a phone | corners |
| `two_thumbs` | two thumbs holding the page by its left and right edges, strong perspective | corners |
| `landscape_page` | a landscape page in a landscape frame, turned 20 degrees | corners |
| `thumb_corner_shadow` | a thumb over the top-left corner and a shadow bar across the page | corners |
| `no_document` | a wood table, a coin and a pen, no page | fallback |

The first 16 scenes (through `jpeg_noise`) and `no_document` were used while the detector was
written and tuned. The 8 from
`low_contrast_shadow` to `thumb_corner_shadow` were added after that and nothing was adjusted
for them at first; the detector was then changed twice more (how candidate quads are ranked,
and a preference for an enclosing quad), so they are not a clean test either. A clean test is
the random scenes below.

**Random scenes.** `Scenes.random(seed)` draws a page at random: size, roll up to 32 degrees,
pitch up to 30, yaw up to 20, one of six tables (dark, mid, light, wood, tiles), five papers,
sometimes a shadow bar or a gradient, a thumb on an edge, a pen, JPEG noise. The page is
always fully in the frame. Seeds 1 to 40 were used while tuning; seeds 41 to 100 were not
looked at until the detector was fixed, and are what the spec asserts.

## Before and after, 2026-12-09

**Before:** the detector from M2 and M5 (`detectQuad`): Otsu threshold on a 400 px copy, then
the extreme points (by x + y and x - y) of the largest bright connected component. It returns
only a quad, with no confidence, so "found" is "not the full-frame fallback". The first 17
rows of the "Before" columns were committed (and measured) before the detector was changed.

**After:** `detectDocument` in `js/edges.js` (below), run by the worker on the decoded photo.
The live viewfinder still uses `detectQuad`, unchanged.

Corner error is the largest of the four corners, as a share of the page diagonal.

| Scene | Before: error | Before | After: error | After |
|---|---|---|---|---|
| `easy` | 0.27% | ok | 0.20% | ok |
| `low_contrast` | 20.03% | MISS, sure of it | 0.20% | ok |
| `very_low_contrast` | 21.70% | MISS, sure of it | 0.18% | ok |
| `shade_gradient` | 0.36% | ok | 0.19% | ok |
| `cast_shadow` | 40.66% | MISS, sure of it | 0.19% | ok |
| `wood_clutter` | 0.39% | ok | 0.20% | ok |
| `tiles_lines` | 28.65% | MISS, sure of it | 0.20% | ok |
| `rotated_35` | 0.64% | ok | 0.20% | ok |
| `strong_perspective` | 0.36% | ok | 0.27% | ok |
| `finger_edge` | 0.24% | ok | 0.19% | ok |
| `finger_corner` | 16.16% | MISS, sure of it | 0.20% | ok |
| `fills_frame` | 0.22% | ok | 0.19% | ok |
| `partly_out` | 16.31% | WRONG, sure of it | (whole frame) | fallback, not confident (right) |
| `id_card` | 62.10% | MISS, sure of it | 0.20% | ok |
| `id_card_dark` | 0.89% | ok | 0.20% | ok |
| `jpeg_noise` | 0.26% | ok | 0.20% | ok |
| `low_contrast_shadow` | 23.70% | MISS, sure of it | 28.99% | MISS, says not sure (its best guess is wrong) |
| `noisy_low_contrast` | 27.33% | MISS, sure of it | 0.19% | ok |
| `yellow_pad_wood` | 0.25% | ok | 0.21% | ok |
| `dark_booklet` | 40.05% | MISS, sure of it | 0.21% | ok |
| `small_page_clutter` | 0.84% | ok | 0.24% | ok |
| `two_thumbs` | 0.31% | ok | 0.23% | ok |
| `landscape_page` | 0.52% | ok | 0.20% | ok |
| `thumb_corner_shadow` | 50.75% | MISS, sure of it | 0.18% | ok |
| `no_document` | n/a | fallback (right) | n/a | fallback, not confident (right) |

- Of the 23 scenes with a findable page, **13 were within 2% before and 22 are now.** Before,
  all 10 misses were returned as if sure; the new detector's one miss (`low_contrast_shadow`)
  says it is not sure. A miss before was typically 16% to 62% of the diagonal off.
- The new detector's 0.2% is deliberate: the corners are moved inward by 0.2% of the page's
  shorter side (at least 2 px), so the crop has no dark fringe of the table. Without that the
  error was 0.01% to 0.03%, but the scans had a faint dark line along their edges.
- `partly_out` and `no_document` fall back to the whole frame with `confident: false`, as
  intended. The old detector claimed a (wrong) quad for the page that runs out of the frame.
- **Random scenes, seeds 41 to 100 (60 scenes, not looked at while tuning):**

| | Within 2% | Sure and wrong | Not sure |
|---|---|---|---|
| Before (`detectQuad`) | 17 of 60 (28%) | 42 | 1 |
| After (`detectDocument`) | 53 of 60 (88%) | 2 (3%) | 10 (7 of them with the right corners) |

  Seeds 1 to 40 (used for tuning), for reference: 15 of 40 before, 34 of 40 after. Where the
  new detector fails: tiled tables whose bright grout lines look like paper edges, a pen
  across a shadowed edge on a light table, and a shadow edge about as strong as the page
  edge. It was sure and wrong in 2 of the 60 (seeds 47 and 74: a light table, a shadow, and a
  pen or a thumb).
- The photos the tests use (`tests/fixtures/generate.py` knows their true corners): the old
  detector put the top corners of the ID-card photos 8% to 12% of the diagonal off (it cut off
  the orange header band, which is darker than its threshold) and the pages 0.2% to 0.4% off.
  The new one is within 0.2% on all four. This is why three golden cases changed (below).

### Time and memory

Detection alone on a 3200 px photo, headless Chromium, this laptop: the first call in a worker
takes 75 to 110 ms (the JIT is cold); later calls take 35 to 70 ms. The old detector took 7 to
12 ms. Ten-page scan (`perf.spec.js`, 3 runs against `main`, alternating):

| Scenario | Time (add + scan) | Base in the same session | Peak renderer |
|---|---|---|---|
| Aadhaar preset, black & white, PDF | 7.40 s (1.42 + 5.98) | 7.00 s (0.97 + 6.02) | 264 MB (base 260) |
| Aadhaar preset, colour, PDF | 11.79 s (1.43 + 10.33) | 11.28 s (0.98 + 10.30) | 261 MB (base 258) |

Adding ten photos takes about 0.45 s longer (45 ms a photo); the totals are 5.7% and 4.6%
above the base, within the 20% allowed, and peak renderer memory is within 4 MB of it. The
app shell is 51.2 KB gzipped (budget 100 KB).

## How the new detector works (`js/edges.js`)

1. A 512 px working copy: luminance, and two chroma planes (so a coloured card as bright as the
   table still has an edge).
2. A grey closing of the luminance (a 5 px window) fills in text, a pen and other thin dark
   marks, so a block of text is not a rectangle of edges. Then a blur.
3. Edge points: the gradient direction that is strongest across the three planes, thinned to
   a one-pixel ridge. The threshold follows the image's own noise.
4. Lines: an orientation-constrained Hough vote (each point votes only for lines within 3
   degrees of its own edge direction); take the strongest line, fit it to its points, remove
   them, repeat (16 lines at most).
5. Quads from four of those lines: convex, at least 10% of the frame, corner angles of 40 to
   140 degrees, opposite sides within 38 degrees of parallel, corners inside the frame. Each is
   scored by how much of its outline is a real edge: the median colour 3 to 8 px inside
   differs from the median 3 to 8 px outside by more than the scene's own texture, and in the
   same direction all along the side (wood grain flips; a page edge doesn't). Medians mean a
   line thinner than 3 px (grout, a pen's edge) is not an edge. Support counts squared, so one
   weak side costs more than a short one. A quad that encloses the best one, with every side
   strongly supported and nearly the same score, wins (a coloured header band makes a smaller
   quad inside a card).
6. Confidence: no quad, a side under 55% supported, or under 72% of the outline supported:
   fall back to the whole frame, `confident: false`. Two clearly different outlines that do not
   contain one another and score within 15% of each other: the better one is returned, with
   `confident: false`.
7. Refinement on the full-size photo: each side is searched for its edge at 36 places (a
   profile across it, averaged along it, with a sub-pixel peak), and a trimmed line fit gives
   the final side; then the small inset above.

## Deviations from the plan, and limits

- **The working size is 512 px, not 800 to 1000.** The time budget (a 10-page scan within
  1.2 times of `main`) is the reason: at 512 px detection costs about 45 ms a photo, and the
  refinement on the full-size photo supplies the precision. A 40-scene comparison at 800 px gave
  the same result (32 against 31 sure-and-right of 40) at about 2.4 times the time.
- The area floor is 10%, not about 15%: the scene `small_page_clutter` (a page 13% of the
  frame) was otherwise lost to a wrong quad that was returned as sure. Below 10% the same
  flaw is still there.
- No separate region-based cue (a threshold-and-component pass, like the old one) was added:
  the colour planes cover the low-contrast cases and the benchmark did not need one.
- The corner hidden under a thumb (`finger_corner`) works because the sides are fitted as
  lines and meet where the corner would be; the thumb is synthetic.
- Not measured: real photos, real tables, real phone cameras, HEIC, very dark rooms, an open
  book, curled pages, overlapping sheets, glossy cards with reflections.
- WebKit was not run locally (it runs in CI); the benchmark itself is Chromium-only.
  The detector uses `OffscreenCanvas`, which the worker already needed.
- After the user edits the corners the page keeps `confident: false`; clearing it is left to
  the code that shows the message.

## Golden tests

The golden tests photograph a synthetic page and card and use the automatic corners, so a
more accurate detector changes their output. In Chromium 55 of the 58 cases pass unchanged
(file sizes within the existing tolerance, though most outputs moved by a few percent because
the crop is no longer 0.2% to 0.4% too tight). Three cases changed outside the tolerance and
were re-recorded (only those three lines of `tests/golden/chromium.json`). WebKit failed on
exactly the same three cases with the same new geometry, so the same three lines of
`tests/golden/webkit.json` were re-recorded from the CI output:

- `cards-colour-pdf` and `card-keep-match-bw-pdf`: the old detector cut the orange header off
  the card photos, so the card's aspect ratio was 1.82 (true 1.49) and the output 1011 x 555
  px; it is now 1011 x 679 (the true corners give 1.49). The old output was wrong.
- `custom-bw-jpg`: a Custom 30 to 120 KB black & white JPG now chooses 72 DPI at quality 75
  instead of 85 DPI at quality 53, 117 KB either way. A fraction of a percent more page in the
  crop moved it across a step of the size search.

Run the benchmark with `cd tests && npx playwright test --project=chromium detect.spec.js`.
Each scene's result is written to `tests/.out/detect/`.
