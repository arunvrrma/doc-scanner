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
- **Found** means the detector returned a quad other than the whole-frame fallback.
  A scene marked *fallback* has no usable page (the page runs out of the frame, or there is
  none): there the right answer is the fallback, not a quad.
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
| `no_document` | a wood table, a coin and a pen, no page | fallback |

## Before: the current detector (`detectQuad`), 2026-12-09

The detector is the one from M2/M5: Otsu threshold on a 400 px copy, then the extreme points
(by x + y and x − y) of the largest bright connected component. It returns only a quad, with
no confidence, so "found" is "not the full-frame fallback".

| Scene | Corner error | Result | Found | ms |
|---|---|---|---|---|
| `easy` | 0.27% | ok | yes | 9 |
| `low_contrast` | 20.03% | miss | yes | 10 |
| `very_low_contrast` | 21.70% | miss | yes | 13 |
| `shade_gradient` | 0.36% | ok | yes | 8 |
| `cast_shadow` | 40.66% | miss | yes | 8 |
| `wood_clutter` | 0.39% | ok | yes | 7 |
| `tiles_lines` | 28.65% | miss | yes | 8 |
| `rotated_35` | 0.64% | ok | yes | 8 |
| `strong_perspective` | 0.36% | ok | yes | 8 |
| `finger_edge` | 0.24% | ok | yes | 8 |
| `finger_corner` | 16.16% | miss | yes | 8 |
| `fills_frame` | 0.22% | ok | yes | 9 |
| `partly_out` | 16.31% | wrong (it claims a quad) | yes | 9 |
| `id_card` | 62.10% | miss | yes | 15 |
| `id_card_dark` | 0.89% | ok | yes | 10 |
| `jpeg_noise` | 0.26% | ok | yes | 9 |
| `no_document` | n/a | fallback | no | 6 |

**9 of the 15 scenes that have a findable page are acceptable**, and the 6 misses (two low
contrast, cast shadow, tiled table, hidden corner, ID card on a light table) are missed *with no sign of it*: the
detector returns a wrong quad as if it were sure. It also claims a quad for the page that
runs out of the frame. Only the no-page scene falls back, because a flat wood table has no
large component.

Run it with `cd tests && npx playwright test --project=chromium detect.spec.js`. Each scene's
result is written to `tests/.out/detect/`.
