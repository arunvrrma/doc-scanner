# Scan to A4: implementation milestones

The build plan for **Scan to A4**: an installable, offline document scanner published from
`arunvrrma/doc-scanner` at `https://arunvrrma.github.io/doc-scanner/`. It comes from the
discovery of 2026-12-08 and the owner's decisions below.

This file is meant to live in the new repository as `docs/milestones.md`. Keep it free of
private references: no personal email, no links to private repositories or chats, no local
paths.

## Decisions (owner, 2026-12-08)

| # | Decision |
|---|---|
| 1 | **Fresh repository with one initial commit.** No history is carried over. |
| 2 | **MIT license.** |
| 3 | **OCR is not in the MVP.** It comes in phase 2 as an opt-in download. |
| 4 | **Share sheet only** (Web Share with files), with download as the fallback. No direct Google Drive or OneDrive APIs. |
| 5 | **Hindi UI in phase 2.** |
| 6 | **No build step.** Native ES modules, with CI checks in place of a build. |
| 7 | **The MVP stores nothing on the device.** Phase 2 adds opt-in recent scans. |
| 8 | **Commit identity:** `arunvrrma <42537381+arunvrrma@users.noreply.github.com>`. The name is the GitHub handle. |

## Rules for every session

- **One milestone per session and per pull request.** Branch `m<N>-<slug>` from an
  up-to-date `main`. Open a PR and don't merge it: the owner merges.
- **Work order:** read this file and `CLAUDE.md`, do the milestone, and make its
  acceptance tests pass in CI. Then tick the milestone's boxes here in the same PR and add
  a dated line under [Progress](#progress).
- **Privacy is the product:**
  - no network requests outside the app's own origin;
  - no analytics, no CDNs, no fonts from the web;
  - documents never leave the device unless the user shares them.
  - Any change that would break one of these needs the owner's decision first.
- **Commits:**
  - Author and committer use the noreply address above.
  - No `Claude-Session:` or other trailers that link to private sessions. No
    `Co-Authored-By` lines either.
  - Messages say what changed and why. They never mention other projects.
- **Tests:** synthetic fixtures with fake data only. Never commit real documents, real
  photos or screenshots of real documents.
- **Browser support:** verify it in MDN browser-compat-data or caniuse before relying on
  an API. Don't claim something works on a phone unless it was tested on a phone; list it
  under "Owner to test".
- **Targets:** Android Chrome and iOS Safari (as a home-screen app) are primary. Windows
  Edge is secondary.

## Target architecture (MVP)

```
index.html             app shell; CSP meta; no inline scripts, styles or handlers
app.css
js/main.js             UI state and wiring
js/capture.js          camera viewfinder, torch, batch capture
js/detect.js           corner detection
js/geometry.js         homography and quad helpers
js/pipeline.worker.js  decode, warp, enhance, encode one page at a time (OffscreenCanvas)
js/pdf.js              PDF writer
js/size.js             size targeting (DPI ladder, JPEG quality search, padding)
js/presets.js          upload presets with their sources and the date checked
sw.js                  VERSION + FILES, cache-first, update prompt
manifest.webmanifest
icons/
tests/                 Playwright specs, fixture generator, helpers
.github/workflows/     ci.yml (every PR), pages.yml (added in M8)
docs/milestones.md     this file
LICENSE  README.md  CLAUDE.md
```

**CSP** (meta, because GitHub Pages can't set headers):
`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:;
connect-src 'self'; worker-src 'self'; manifest-src 'self'; font-src 'none';
object-src 'none'; base-uri 'none'; form-action 'none'`, plus
`<meta name="referrer" content="no-referrer">`.

**Baseline numbers** (Chromium, laptop, synthetic 12 MP photos):

| Case | Time | Peak renderer memory |
|---|---|---|
| 1-page scan | 0.5–0.7 s | 220–380 MB |
| 10-page scan | 6–10 s | 820–1005 MB |

## MVP milestones

### M0: Bootstrap the repository
Goal: a clean, private repository with the current app, a test harness and CI.
Nothing is public yet.

- [x] **Owner:** in GitHub → Settings → Emails, turn on "Keep my email addresses private"
      and "Block command line pushes that expose my email".
- [x] **Owner approves**, then: `gh repo create arunvrrma/doc-scanner --private`. It stays
      private until M8.
- [x] Set up the local repo:
      - `git init -b main` in a new folder;
      - set `user.name` and `user.email` per decision 8 *before* the first commit.
- [x] Copy the app as the PWA baseline: `index.html`, `app.css`, `app.js`,
      `manifest.webmanifest`, `sw.js`, `icons/`. The baseline is the generated PWA spike,
      which has no `claude:search` meta and no host hooks.
- [x] Add these files:
      - `LICENSE` (MIT);
      - a public `README.md`: what it is, privacy, presets with sources, install steps per
        platform;
      - `CLAUDE.md` with the "Rules for every session" above;
      - `.gitignore` (test output, `node_modules/`, generated fixtures);
      - `docs/milestones.md` (this file).
- [x] Set up `tests/`:
      - `package.json` (dev only: `@playwright/test`, `axe-core`, `html-validate`);
      - a fixture generator: synthetic 12 MP photos of a fake certificate and a fake ID
        card, with skew, dark background, shadow and fake EXIF/GPS;
      - specs for every preset fitting its limits, no requests outside the origin, zero
        CSP violations, offline reload and scan, the SW update prompt, and output
        metadata (no PDF Info/XMP, no JPEG EXIF/GPS).
- [x] `.github/workflows/ci.yml` runs on every PR and on `main`:
      - `html-validate`;
      - Playwright on Chromium **and WebKit**;
      - `qpdf --check` on the output PDFs;
      - gitleaks on the tree and the history.
- [x] One initial commit, then check it: `git log --format='%an %ae %cn %ce%n%B'` shows
      only the noreply address and no private links.
- [ ] Push (done). Protect `main`: CI required, no force pushes.
      **Blocked:** GitHub's free plan has no branch protection or rulesets on private
      repositories. Apply it once the owner upgrades, or when the repository goes public in M8.
      Required checks: `lint`, `test (chromium)`, `test (webkit)`, `gitleaks`; enforce for
      admins; no force pushes; no deletions.

Accept when: CI is green on Chromium and WebKit, and a grep for private terms returns
nothing.

### M1: Split into modules, behaviour unchanged
Goal: the file layout above, with no visible change.

- [x] Move `app.js` into `js/*.js` ES modules (`<script type="module">`).
- [x] Add golden tests:
      - for each preset × look × format on the fixtures, record the page count, page size
        (595 × 842 pt) and DPI, and check that the size is within limits;
      - the new code must match within tolerance.
- [x] `sw.js` `FILES` lists every module.
- [x] Add a CI check: every app file is in `FILES`, and `VERSION` changes when any app file
      changes.

Accept when: the golden tests pass, the CI file-list check passes, and there are zero CSP
violations.

### M2: Memory-safe pipeline in a Worker
Goal: 10 pages without running out of memory on low-end phones.

- [x] Keep each page as its original `Blob` plus corners plus rotation. Don't keep
      full-size canvases on the main thread.
- [x] `pipeline.worker.js` takes one page at a time:
      `createImageBitmap(blob, {imageOrientation:'from-image', resizeWidth…})`,
      `OffscreenCanvas`, warp, enhance, encode. It returns bytes and releases its
      buffers (`width = 0`).
- [x] Size targeting: choose the DPI and quality from page 1, or from a downscaled proxy,
      then render the other pages once. Re-render only if the total misses the limit.
- [x] Previews come from the encoded output, at a small size.
- [x] Progress ("Page 3 of 10") and a Cancel button.
- [x] An unreadable photo is skipped with a message naming it. The rest of the batch
      continues.

Accept when:
- peak renderer RSS for 10 pages is ≤ 300 MB in the Playwright memory test (Chromium);
- the 10-page time is no worse than baseline + 20%;
- the golden tests still pass.

### M3: Production PWA
Goal: installable and offline everywhere it can be.

- [x] Use the manifest as in the baseline: `id`, name, icons (any and maskable),
      `display: standalone`, theme, and shortcuts ("Scan ID card", "Aadhaar update").
- [x] Service worker:
      - cache-first and versioned;
      - "An update is ready — Reload" bar;
      - reloads only on update, never on the first install.
- [x] iOS: `apple-touch-icon` and `apple-mobile-web-app-title`. Show a one-time "Share →
      Add to Home Screen" hint on iOS Safari when the app isn't installed.
- [x] Write the kill-switch `sw.js`, which deletes the `scan-a4-*` caches and unregisters,
      as `tools/kill-switch-sw.js`. Don't deploy it.

Accept when:
- there are no Chromium installability errors (CDP `Page.getInstallabilityErrors`);
- the offline test passes on Chromium and WebKit;
- the update test passes.

### M4: Accessibility, touch and dark mode
Goal: usable by keyboard, screen reader and thumb.

- [x] "Choose photos" is a real `<button>`. Segmented options use visually hidden but
      focusable radios, with a visible focus ring.
- [x] Every control has a label (`<label for>` for the preset menu). The ↑ and ✕ style
      buttons get `aria-label`s.
- [x] `role="status"` / `aria-live` for the busy, progress, result and error messages.
- [x] Corner editor:
      - `role="dialog"`, focus moves into it and returns afterwards, Escape cancels;
      - arrow keys nudge the selected corner (Shift for larger steps);
      - Tab moves between corners.
- [x] All interactive targets are ≥ 44 × 44 px at a 360 px width.
- [x] Dark mode via `prefers-color-scheme`. Scan previews stay on white.

Accept when:
- axe reports no serious or critical issues at 360 px and 1000 px, in light and dark
  mode;
- a scripted keyboard-only test runs the whole flow from adding photos to downloading;
- the target-size test passes.

### M5: Camera capture
Goal: scan without leaving the app.

- [x] Viewfinder:
      - `getUserMedia({video:{facingMode:{ideal:'environment'}, width:{ideal:3840}}})`;
      - a live edge outline from `detect.js` on a downscaled frame, at 5–10 fps;
      - a shutter button.
- [x] Capture with `ImageCapture.takePhoto()` where available, falling back to a full video
      frame. Store it as a `Blob`.
- [x] Batch mode: keep shooting pages with a page counter. Done returns to the page list.
- [x] Torch toggle only when `getCapabilities().torch` is true.
- [x] Permission denied or no camera: explain it and offer the file input
      (`accept="image/*"`, `capture="environment"`).
- [x] Stop the camera tracks whenever the viewfinder closes or the page is hidden.

Accept when:
- the Playwright test with Chromium's fake camera captures 3 pages into a scan;
- there are no CSP violations;
- tracks are stopped after closing.

**Owner to test:** the viewfinder in the iPhone home-screen app, torch on Android, the
Edge webcam.

### M6: Page management
Goal: fix a multi-page document before creating it.

- [x] Thumbnails with the outline. Reorder by drag (pointer events) and by Move
      earlier/later buttons.
- [x] Rotate, retake (opens the camera for that page), delete with undo.
- [x] After capture, the automatic corners are confirmed with one tap, or adjusted in the
      editor.

Accept when: Playwright tests for reorder (drag and buttons), rotate, delete/undo and
retake (fake camera) pass, and keyboard reorder works.

**Owner to test:** dragging by the grip on Android Chrome and in the iPhone home-screen app
(the page must not scroll while dragging, and must scroll near the top and bottom edges),
and Retake on both phones.

### M7: Output and sharing
Goal: get the file where it needs to go.

- [x] Share comes first. "Share" (Web Share with files) is the primary button when
      `navigator.canShare({files})` is true; Download is always offered.
- [x] File-naming template: `<preset>-<YYYY-MM-DD>[-n].<ext>`, editable before saving.
- [x] Wording everywhere: "Your photos never leave this device unless you share them."
- [x] A clear message for photo formats the browser can't decode, such as HEIC on some
      platforms.
- [x] Every preset shows its source and "checked December 2026".

Accept when:
- the naming test passes;
- a share-button test passes with a stubbed `navigator.share`;
- all golden tests are green.

**Owner to test:** Share → Drive, Files, WhatsApp and Gmail on Android and iPhone with a
5 MB PDF.

### M8: Go public (owner gate)
Goal: publish safely.

- [x] Every item on the pre-publish checklist is ticked in the PR:
      - only the noreply address in the history;
      - gitleaks clean;
      - no private terms;
      - fixtures synthetic;
      - metadata tests pass;
      - LICENSE present;
      - README wording matches the behaviour.
- [x] Size budget in CI: app shell ≤ 100 KB gzipped.
- [x] `.github/workflows/pages.yml`: on `main` after CI passes, deploy only the app files
      with GitHub's official Pages upload and deploy actions.
- [x] `main` is protected (CI required, no force pushes), if M0 couldn't do it on a private
      repository.
- [x] **Owner:** make the repository public, set Pages → Source to GitHub Actions, and
      enforce HTTPS.

Accept when: the site loads at `https://arunvrrma.github.io/doc-scanner/`, and the
Playwright smoke test against the live URL passes (offline, no third-party requests).

### M9: Phone test round and 1.0.0
Goal: proven on real devices.

- [ ] The owner runs the test list below on Android, iPhone and Windows and files issues.
      **Deferred by the owner's decision on 2026-12-09:** 1.0.0 is released first, and the
      phone round continues afterwards. Issues found become fixes or enhancements.
- [x] Tag `v1.0.0`. Write the release notes (the GitHub release, and "Known gaps in 1.0.0"
      in the README).

**Phone test list:**
- install on all three platforms;
- offline in flight mode;
- camera and torch;
- a 10-page colour scan on the lowest-memory phone available;
- share to Drive, Files, WhatsApp and Gmail;
- shortcuts;
- HEIC photos;
- an upload to each portal where possible without submitting real data.

Accept when: no open issues of severity high or above.

## Phase 2 (after 1.0.0, one milestone each)

- **P1 OCR and searchable PDF:**
  - self-hosted Tesseract.js 7 (`eng+hin`, best_int), lazy-loaded behind "Make
    searchable (downloads about 6 MB once)";
  - never in the precache;
  - the text-only layer merged under the page images;
  - LICENSE/NOTICE in `vendor/`.
- **P2 Share Target:** receive photos shared from the gallery or camera (POST +
  service-worker handler). Android Chrome and desktop only.
- **P3 PDF import:** pdf.js 6.x, lazy-loaded.
- **P4 Redaction and watermark:** black boxes burned in, and a "copy" watermark.
- **P5 Recent scans (opt-in):**
  - off by default;
  - capped at 20 scans or 200 MB;
  - "Clear all";
  - `navigator.storage.persist()` requested when turned on.
- **P6 Hindi UI:** a strings table, a language switch, system Devanagari fonts.
- **P7 Better edge detection** for light backgrounds and low contrast (own code, not
  OpenCV.js).
- **P8 Auto-capture when steady**, and Screen Wake Lock during long scans.

## Progress

<!-- One dated line per merged milestone, newest last. -->

- 2026-12-08 **M0** (bootstrap): private repository created, one initial commit with only the
  noreply identity, baseline PWA, docs, Playwright harness and CI. CI is green on Chromium
  (25 tests) and WebKit (24 tests; the camera spec is Chromium-only), with `qpdf --check` on
  16 output PDFs, html-validate, gitleaks (history and tree) and the private-terms check. Two
  small deviations: `type="button"` was added to the baseline's buttons so the HTML validates,
  and the Pages step in M8 no longer names the upload action, so the private-terms grep stays
  empty. Open: branch protection (see M0).
- 2026-12-08 **M1** (modules): `app.js` split into eight ES modules under `js/` with no
  behaviour change. Golden tests (58 cases: every preset × look × file type, plus two-page,
  ID-card and keep-shape scans) were recorded on the baseline before the split, Chromium
  locally and WebKit from the baseline's CI run. The modules reproduce both goldens byte for
  byte. `tests/check-sw.js` runs in the lint job: every app file is in `FILES`, and `VERSION`
  changes with any app file (now `v2`). CI is green: Chromium 83 tests, WebKit 82 (+1
  skipped), `qpdf --check` on 49 PDFs each. Deviations: two modules not in the target list,
  `js/pipeline.js` (main thread until M2 turns it into the worker) and `js/encode.js` (the
  encoders); `capture.js` waits for M5. The baseline can't fit a black-and-white JPG under
  50 KB and says so; the golden records that as a known miss.
- 2026-12-08 **M2** (worker pipeline): measured first on `main` (`docs/perf.md`: 10 pages,
  black & white 6.98 s and 1202 MB peak renderer memory, colour 21.62 s and 1467 MB). The
  page list now keeps each photo as its `File` plus corners and rotation;
  `js/pipeline.worker.js` (a module worker) decodes, warps, enhances and encodes one page at
  a time and frees each buffer as soon as it's used. The size search runs on the first sheet
  and renders the rest once, re-rendering only if the whole file misses. After the change:
  black & white 7.61 s and 263 MB, colour 11.74 s and 260 MB, against 7.05 s and 21.52 s for
  the baseline run alongside (+8% and −45%), with the same file size, DPI and quality. All 58 Chromium golden cases are byte-for-byte identical. The new
  `perf (chromium)` CI job enforces 300 MB and base + 20% against the PR's base commit. New
  specs cover progress, Cancel, a skipped unreadable photo, previews, rotation and the quad
  maths. Deviations: `js/pipeline.js` became the worker; `byteLimits` moved to
  `presets.js`; the B&W threshold uses column sums over a sliding band of rows instead of a
  full integral image, which gives exact sums and needs far less memory; the worker is
  stopped between jobs so its memory goes back. The app now needs Chrome or Edge 80+, or
  Safari 16.4+ (OffscreenCanvas in workers), and says so on older browsers.
  **Owner to test:** a 10-page colour scan on the lowest-memory phone available (Android
  and iPhone home-screen app), and Cancel during a scan.
- 2026-12-08 **M3** (production PWA): `tests/specs/install.spec.js` asks Chromium itself (CDP
  `Page.getInstallabilityErrors` and `Page.getAppManifest`): no errors. Chromium's headless
  shell reports no errors for anything and Playwright's contexts are incognito, so the check
  runs the full Chromium (new headless) with a throwaway profile, and a control test with an
  icon-less manifest proves it catches `manifest-missing-suitable-icon`. The manifest is the
  baseline's, with `purpose: "any"` and the PNG type spelled out; tests check every icon's
  size against its file, the 180 px `apple-touch-icon`, `apple-mobile-web-app-title`, and
  both shortcut URLs offline. The service worker precaches with `cache: 'reload'` (no stale
  files from the HTTP cache) and is now `v4`; the page also follows a worker already
  installing when it registers, and checks for an update when the app becomes visible again.
  The update test now also checks that the first install never reloads and that a waiting
  version is offered on the next visit. New: a "Tap Share, then Add to Home Screen" hint on
  iPhone and iPad when not installed (a labelled aside with "Got it"; one `localStorage` flag,
  nothing else stored), and `tools/kill-switch-sw.js` (not deployed, tested on a copy of the
  app). CI is green: Chromium 98 tests, WebKit 94 (+4 Chromium-only skipped), `qpdf --check`
  on 54 PDFs each, perf, lint and gitleaks. Deviations: the hint shows until it is dismissed
  once, rather than on one visit only; `navigator.standalone` is not in browser-compat-data
  (Apple-only, feature-detected); manifest shortcuts don't exist on iOS. The Playwright port
  can be set with `PW_PORT`.
  **Owner to test:** install on Android Chrome (prompt, maskable icon, both shortcuts) and
  Windows Edge; on iPhone and iPad, the hint in a Safari tab, "Got it", no hint in the
  home-screen app, the home-screen icon and title; offline in flight mode; the update bar
  reaching an installed app resumed from the background.
- 2026-12-08 **M7** (output and sharing): the result suggests `<preset>-<YYYY-MM-DD>[-n].<ext>`
  (the device's local date, not UTC) in a labelled "File name" field that can be edited
  before saving; the name is made safe for Windows, Android and iOS, and an empty one falls
  back to the suggestion. "Share" (Web Share with files: Chrome Android 76, Safari and iOS
  14, Edge 81 and Chrome 89 on Windows, per MDN browser-compat-data) is the first and
  primary button when `navigator.canShare({files})` accepts the files; the Download links
  are always there and become primary without it. A closed share sheet is not an error;
  other share failures say to use Download. The privacy sentence is in the header, the page
  description and next to the result. Photos the browser can't decode are still skipped,
  and HEIC/HEIF ones (by type or extension) are now named as such, with how to save JPEG
  instead. The three portal presets show their source as a link the user may open (the app
  never fetches it) and "checked December 2026". New `tests/specs/output.spec.js` (12 tests:
  naming in the Asia/Kolkata time zone at 01:00, numbering, editing, Share with a stubbed
  `navigator.share` and `canShare`, the fallbacks, the HEIC message, the sources); all golden
  tests unchanged. Chromium 99 tests pass locally. Deviations: the general size presets
  (Under N KB, Best quality, Custom) have no source to cite, so they say they are not a
  portal's rule instead of showing a source and date; their names are `under-500kb`,
  `best-quality`, `custom-size` and so on; a scan of several JPGs shares them together under
  one Share button; `tests/playwright.config.js` takes the port from `PW_PORT`.
  **Owner to test:** Share → Drive, Files, WhatsApp and Gmail on Android and iPhone with a
  5 MB PDF (Best quality, colour, several pages) and with two JPGs at once; HEIC photos on
  Android Chrome and the iPhone home-screen app (which ones decode, which show the message);
  the downloaded file keeps the edited name on Android, iPhone and Windows Edge; Share on
  Windows Edge.
- 2026-12-08 **M5** (camera): "Take photos" opens a full-screen viewfinder (`js/capture.js`):
  `getUserMedia` with the rear camera and 3840 px ideal width, a live outline from
  `detect.js` on a 400 px copy of the frame every 150 ms (about 6 fps), a shutter, a page
  counter and Done. Each shot is a `Blob` from `ImageCapture.takePhoto()` (Chrome and Edge
  60+, Safari 18.4+ per MDN browser-compat-data), or a full video frame encoded as JPEG when
  it is missing, fails or takes over 8 s; after one failure the session uses frames. Done or
  Escape hands the shots to `addPhotos()`, the path chosen photos take, so they are decoded,
  detected and thumbnailed in the worker like any photo. The torch button appears only when
  `getCapabilities().torch` is true. Blocked, missing or busy cameras get an explanation and
  a file input with `capture="environment"`. The tracks stop when the viewfinder closes, when
  the page is hidden (the camera restarts when it is shown again) and on `pagehide`. New
  camera specs (Chromium fake camera): 3 pages captured into a 3-page PDF with no CSP
  violations or outside requests and no live tracks after Done; Escape and hide/show; the
  frame fallback; the torch; a synthetic canvas camera for the live outline; permission
  denied and no camera (these last three on WebKit too). `PW_PORT` sets the test server
  port. Deviations: Done and Escape both keep the pages taken (there is no discard); the
  shot is kept in the format the camera returns (Chromium's fake camera gives PNG, phones
  normally JPEG); the torch is not in MDN browser-compat-data, so it is purely
  feature-detected. `sw.js` is `v5`.
  **Owner to test:** the viewfinder in the iPhone home-screen app (permission prompt,
  `takePhoto()` on iOS 18.4+, pausing when switching apps), torch on Android, the Edge
  webcam, and the "Take or choose a photo" fallback after denying camera access on Android
  and iPhone.
- 2026-12-09 **M6** (page management): each page is a card in an ordered list: the
  thumbnail with the blue outline of its corners, "Page N", and six labelled icon buttons
  (Move earlier, Rotate, Move later, Corners, Retake, Delete; at least 44 × 44 px at a 360 px
  width). A grip button on the thumbnail drags the page with pointer events and pointer
  capture (touch, pen or mouse; with a mouse the whole thumbnail drags); the other cards make
  way as it moves, the window scrolls near its top and bottom edges, and Escape cancels.
  Keyboard: the arrow keys on the focused grip move the page by one, Home and End to the
  ends (its description says so), and the Move buttons work with Enter or Space; the focus
  stays with the moved page. Rotate turns the page a quarter turn clockwise (thumbnail,
  corners and output). Retake opens the viewfinder for that page in a single-shot mode
  ("Retaking page N") that closes after one photo and replaces the page's photo, corners and
  rotation in place; when the camera can't start, the file-input fallback says "for page N"
  and replaces that page. Delete keeps up to 20 deleted pages: an Undo bar (focused after a
  delete) brings back the latest at its old position, then the one before. Camera shots
  (and retakes) are marked for a check: "Edges OK" confirms the automatic corners with one
  tap, "Adjust" (or Corners) opens the editor and Done confirms them, and with two or more to
  check an "All edges OK" bar confirms them all. A `role="status"` region announces moves,
  rotations, deletes, undo, retakes and confirmations. New `tests/specs/pages.spec.js` (8
  tests: buttons with the scan following the new order, keyboard, drag by grip and by
  thumbnail with Escape, rotate with the scan, delete and undo, retake with the fake camera,
  confirming camera shots, retake through the file input when the camera is blocked).
  CI is green: Chromium 125 tests, WebKit 113 (+11 Chromium-only skipped; the known
  live-outline camera flake passed on its retry), `qpdf --check` on 65 and 63 PDFs, perf
  (black & white 10.33 s against 10.32 s on `main`, 276 MB peak), lint and gitleaks; the
  goldens are unchanged. `sw.js` is `v7`. Deviations: the
  check of camera shots does not block Create scan (an unchecked page uses its automatic
  corners); photos chosen from files are not marked for a check; the keyboard reorder is
  on the grip rather than Alt+arrow (Alt+Left is the browser's Back); retaking resets the
  page's rotation.
  **Owner to test:** dragging by the grip on Android Chrome and in the iPhone home-screen app
  (no page scroll while dragging, scrolling near the edges, a long list), Retake on both
  phones, and the Undo bar staying in view while scrolling a long list.
- 2026-12-09 **M4** (accessibility, touch and dark mode, built on M6): "Choose photos" and the
  camera-app fallback ("Take or choose a photo") are real buttons that open the hidden file
  inputs; the fallback button takes the focus when the camera can't start and is described by
  the explanation. The segmented options are real radios in labelled radio groups, invisible
  but covering their whole segment, so they take taps, focus and the arrow keys, and the
  segment shows a 3 px focus ring (`:focus-visible`: Chrome 86, Safari 15.4; WebKit doesn't
  count the focus an arrow key moves between radios as `:focus-visible`, so a class set by key
  presses inside the group keeps the ring there). The preset menu,
  the custom Min and Max fields and every page button have labels (M6 had already replaced the
  ↑ and ✕ buttons with labelled icon buttons). The busy text, the photo messages, the share
  message and the result line are `role="status"` regions that stay in the page while empty,
  so screen readers know them before they change. While the busy screen, the corner editor or
  the camera is open, the page behind is `inert` (Chrome 102, Safari 15.5; a new `js/ui.js`
  keeps track of which overlays are open); Cancel takes the focus during a scan, the focus goes
  back where it was afterwards, and the result's heading (described by the result line) takes
  it when the scan is ready. The corner editor is a labelled modal dialog ("Corners of page
  N"): the focus starts on the first corner, the corners are 44 px buttons ("Top-left corner"
  and so on), Tab goes through them and then the buttons and wraps round, the arrow keys move
  the focused corner 1 px on screen (10 px with Shift) with the magnifier, Escape cancels, and
  the focus returns to the button that opened it. Every button, link, field and radio segment
  is at least 44 × 44 px at 360 px (the portal source link gets a taller tap area without
  moving the text). Dark mode follows `prefers-color-scheme` (Chrome 76, Safari 12.1) with
  `color-scheme: light dark` and the `color-scheme` meta (Chrome 81, Safari 13 / 12.1) for the
  form controls; the scan previews stay on white. New specs: `tests/specs/a11y.spec.js` runs
  axe-core (the existing dev dependency, evaluated by Playwright, so the strict CSP stays on
  and no CSP violation is recorded) on eight states (empty; pages with a skipped HEIC message,
  the Undo bar and the custom size fields; the result; the corner editor; the camera help; the
  iOS hint; and, with Chromium's fake camera, the viewfinder and camera shots waiting for a
  check) at 360 and 1000 px in light and dark mode: no violations of any impact (on the M6 base
  the same checks found `select-name` and `label` (serious) everywhere, `region` in the editor,
  and buttons, the preset menu and fields 36–40 px high). It also checks the target sizes of
  every state at 360 px, no sideways scrolling, the dark colours and the white previews.
  `tests/specs/keyboard.spec.js`: Tab to Choose photos, Enter (the file chooser is answered),
  reorder with the arrow keys on the grip, the corner editor with Space and Enter (nudge,
  Shift, Tab between corners, Tab wrapping, Escape, Done, the focus back on the button), the
  look and placement radios with the arrow keys, Create scan with Enter, the focus on the
  result, the file name typed, Enter on Download and a 2-page PDF with the typed name; plus
  Cancel taking and giving back the focus, and the camera fallback by keyboard. CI is green:
  Chromium 154 tests, WebKit 137 (+17 Chromium-only skipped; the axe, target-size and
  keyboard specs pass on both), `qpdf --check` on 67 and 65 PDFs, perf (black & white 8.40 s
  against 8.35 s on `main`, colour 13.63 s against 13.51 s, 270 MB peak), lint and gitleaks;
  the goldens are unchanged. `sw.js` is `v9`. Deviations: the busy screen
  stays in the page, transparent and click-through, while idle (so its status region is known
  in advance);
  Chrome 80–85 shows no focus ring on the segments (no `:focus-visible`) and Chrome 80–101
  doesn't make the page inert (the editor's Tab wrapping still keeps the focus in it); axe's
  checks are automatic and cannot judge how well the announcements read.
  **Owner to test:** VoiceOver on iPhone (the home-screen app and Safari) and TalkBack on
  Android Chrome: adding photos, the page buttons, the busy and result announcements, the
  corner editor (moving a corner with swipes is not possible there; Done after dragging); dark
  mode on both phones and Windows Edge (system setting on and off while the app is open);
  "Choose photos" and "Take or choose a photo" opening the picker and the camera app on both
  phones.
- 2026-12-09 **M8** (go public, prepared; owner steps pending): the pre-publish checklist is
  in the PR with the command behind each item. Every author and committer in the history is
  a noreply address: `arunvrrma` for every commit made locally, and on the five pull-request
  merges made on GitHub the author is the owner's GitHub display name with the same noreply
  address and the committer is GitHub's own `noreply@github.com`. No other address appears
  anywhere in the history, and no `Co-Authored-By` or session trailers. Size budget: the new
  `tests/check-size.js` (lint job) gzips the app shell, every file in `sw.js` `FILES` (the
  icons and manifest included, because they are precached) plus `sw.js`, and fails above
  100 KB: it is 34.4 KB (88.9 KB raw). New `.github/workflows/pages.yml`: after a successful
  CI run of a push to `main` in this repository, and only if that commit is still the tip of
  `main`, it checks out that exact commit, stages only `sw.js` and its `FILES`
  (`tests/stage-site.js`, which fails on a missing or odd file), and deploys with GitHub's
  configure, upload and deploy Pages actions pinned to commit SHAs. Then `smoke (chromium)`
  and `smoke (webkit)` wait until the site serves this commit's `sw.js` and run
  `tests/specs/live.spec.js` against it: service worker installed with every file
  precached, offline reload, a scan of a synthetic photo, and no request outside the site's
  origin, no CSP violation. CI runs the same spec on both browsers against a staged copy
  under `/doc-scanner/`; the default projects skip it. The private-terms check allows one
  line only: the pinned `uses:` line of the Pages upload action in `pages.yml`; any other
  occurrence still fails. It also skips a worktree's `.git` file. README now names the live
  URL, the camera, the iPhone hint setting, the size budget and the deploy. No app file
  changed (`sw.js` stays `v9`). **Owner steps:** make the repository public, Pages → Source:
  GitHub Actions, enforce HTTPS, protect `main` (see M0 and the PR); then merge, and the
  first deploy and smoke test run.
- 2026-12-09 **M8** (live): the repository is public, Pages serves from GitHub Actions with
  HTTPS enforced, and the `github-pages` environment only deploys `main`. The first deploy
  (merge of the M8 pull request, `sw.js` `v9`) passed: gate, deploy, and the live smoke test
  on Chromium and WebKit against `https://arunvrrma.github.io/doc-scanner/` (service worker
  precaches every file, offline reload, a scan, no request outside the origin). The deployed
  site has the app files only; the tests, docs and workflows return 404. `main` is
  protected: the checks `lint`, `gitleaks`, `test (chromium)`, `test (webkit)` and
  `perf (chromium)` must pass and the branch be up to date, administrators included, with no
  force pushes and no deletions (no review is required: there is one owner).
- 2026-12-09 **Photo quality** (follow-up to M5, after the owner found the in-app camera's
  photos worse than the phone's camera): `takePhoto()` now asks for the largest still size the
  camera reports (`getPhotoCapabilities()`), falls back to plain `takePhoto()` if the camera
  refuses the size, and only then to a video frame; continuous focus is requested where the
  camera lists it; and each shot shows its size in pixels for a few seconds, so a weak
  camera is visible at once. A new **Camera app** button opens the phone's own camera through
  the file input (`capture="environment"`), one photo per tap, for full native quality
  (HDR, night mode and the phone's processing are not available to a web page). Tests: the
  largest size is requested, a refused size falls back to plain `takePhoto()`, continuous
  focus is requested, the Camera app button adds the photo. `sw.js` is `v10`. A web page
  can't match the camera app. On iPhones before iOS 18.4 there is no `takePhoto()` (Safari's
  `ImageCapture` starts at 18.4 in MDN browser-compat-data), so the viewfinder grabs video
  frames; the Camera app button is the better route there.
  **Owner to test:** the size shown after each shot on your phone, compared with the camera
  app's photo; Camera app on Android and iPhone.

- 2026-12-09 **Native camera first** (follow-up to M5, M6 and M4, after the owner tested on a
  real phone: the in-app viewfinder's photos are low quality and the phone's own camera app
  gives the best): on a phone or tablet (`matchMedia('(pointer: coarse)')`; `matchMedia`
  Chrome 9 / Safari 5.1, the `pointer` media feature Chrome 41 / Safari 9 and its `change`
  event Safari 14, and `capture` on file inputs Android Chrome 25 / iOS Safari 10 but in no
  desktop browser, all per MDN browser-compat-data) the primary button is **Take photo**, which
  opens the camera app through `#camFile` (`capture="environment"`; the old Camera app button,
  same id `camAppBtn`). The viewfinder button (`camBtn`) becomes a small secondary "Live camera
  (lower quality)" under the main buttons, with a one-line explanation. On a desktop (fine
  pointer) the webcam viewfinder stays primary ("Take photos with the webcam") and Take photo
  is hidden, because browsers ignore `capture` there. Once there are pages, the primary button
  reads **Take next page**, and a second **Take next page** sits directly under the page list
  (phone only); both open the camera app, the focus returns to the button that was used, and
  `#pagesLive` announces "Page 3 added. Take next page adds another." **Retake** opens the
  camera app on a phone (the file input is clicked in the tap's own handler, so the browser
  allows it) and the webcam on a desktop. **Every** added page, from the camera app, from
  Choose photos and from the viewfinder, is marked for the one-tap corner check (Edges OK,
  Adjust, All edges OK); an unchecked page still uses its automatic corners, so Create scan
  never waits. A page with `confident === false` (set by the edge detection, a separate change;
  `undefined` counts as confident) gets a highlighted card and "Not sure about the edges —
  please check" until it is confirmed or adjusted. README "Use" and the page hint follow the
  behaviour. New `tests/specs/native-camera.spec.js` (desktop and phone layouts, both Take next
  page buttons adding pages through the file chooser, the unchecked scan, checks on chosen
  photos, the not-sure hint, the layout following a pointer change, real touch emulation on
  Chromium), a phone retake through the file chooser and a phone keyboard flow, a phone
  viewfinder test in `camera.spec.js`, and three new axe and target-size states (phone,
  phone with pages and an unsure page, desktop with pages). The phone mode is simulated with a
  stubbed `matchMedia` in the tests (Chromium's and WebKit's touch emulation differ). The
  "not sure" flag is faked by wrapping `Worker` in the test, not by code in the app.
  CI is green: Chromium 180 tests, WebKit 159 (+21 Chromium-only skipped, no retries),
  `qpdf --check` on 72 and 70 PDFs, perf (black & white 8.14 s against 8.13 s on `main`, 272 MB
  peak), lint and gitleaks; the goldens are unchanged. `sw.js` is `v11`. Tested: Chromium and
  WebKit in CI with scripted file choosers, Chromium's fake camera for the viewfinder. **Not tested on a phone:** the camera app, what it returns,
  and the layout on real devices. Deviations: no "Take next page" under the list on a
  desktop (there is no camera app to open); Choose photos is a plain button on a phone, no
  longer primary; "All edges OK" also confirms pages marked not sure.
  **Owner to test:** the camera app on Android Chrome and on the iPhone (Safari tab and the
  home-screen app): that Take photo opens it, and whether Safari returns a JPEG or a HEIC
  (a HEIC that this iPhone's Safari can't decode shows the HEIC message); the **Take next
  page** flow with several pages (both buttons, the focus and scroll position after each photo,
  the list with 10 pages); Retake through the camera app; the corner check on every page; and
  on a desktop (Windows Edge) the webcam path: "Take photos with the webcam" is the main
  button and there is no Take photo button.
- 2026-12-09 **Edge detection** (follow-up: the phone's camera app is now the main way to
  take photos, so detection runs on the finished photo and decides scan quality). Measured
  first, before any change: `tests/specs/detect.spec.js` and `tests/helpers/scenes.js` draw 25
  synthetic scenes with known corners (low contrast, shadows, clutter, tiles, 35 degrees of
  roll and tilt, a thumb on an edge or corner, a page filling or leaving the frame, a coloured
  ID card, JPEG noise) plus random ones; `docs/detect.md` has the method and every number.
  The old detector (`detectQuad`) had 13 of 23 findable pages within 2% of the diagonal, and
  returned every miss as if sure; on 60 random scenes it had 17 right. New `js/edges.js`
  (`detectDocument`, worker only; the live outline still uses the unchanged `detectQuad`):
  512 px working copy with colour planes, closing to drop text, Hough lines, quads scored by
  edge support, each side refined on the full-size photo. After: 22 of 23 within 2% (errors
  about 0.2%, the corners are inset a hair on purpose), the one miss
  (`low_contrast_shadow`) says it is not sure, a page running out of the frame and an empty
  table fall back to the whole frame; 53 of 60 random scenes right, 2 sure and wrong. The
  worker's `load` returns `{quad, confident}` and `main.js` stores `confident` on the page
  (false means the whole-frame fallback or a guess between two readings). Ten-page scan:
  +5.7% (black & white) and +4.6% (colour) time against `main`, peak renderer 264 MB.
  `sw.js` is `v12`. Chromium: all tests pass; three golden cases were re-recorded
  (`cards-colour-pdf`, `card-keep-match-bw-pdf`, `custom-bw-jpg`) because the old corners
  were wrong (the card photos' header band was cut off: 8% to 12% of the diagonal) or 0.3% too
  tight; the other 55 are unchanged. Deviations: 512 px, not 800 to 1000, to stay within the
  time budget (800 px gave no better result in a 40-scene check); area floor 10%, not 15%.
  The benchmark is synthetic: it says nothing sure about real photos.
  **Owner to test:** real documents on real tables (dark desk, light table, wood, a patterned
  cloth, a thumb on the page, a shadow from the phone) from the phone's camera app: does the
  outline sit on the page, and does "Not sure about the edges" appear when it is wrong? Please
  file photos where it is wrong as issues (as files you are happy to share), because real
  accuracy is not known until then. Also: a 10-page scan on a low-memory phone for the extra
  45 ms a photo (more on a phone); iPhone Safari home-screen app (WebKit ran in CI only).
- 2026-12-09 **M9 / 1.0.0 released** at the owner's request, before the phone test round.
  The tag is on the `main` commit that was live at the time and passed CI; `sw.js` is `v12`.
  No app file changed in this milestone, only the README status and "Known gaps in 1.0.0",
  and this file. The phone test list above is still open and the "Accept when" line of M9
  (no open high-severity issues) is not yet shown: development reopens when the owner finds
  issues or asks for enhancements.
