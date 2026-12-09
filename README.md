# Scan to A4

An offline document scanner that runs in the browser. It turns phone photos of documents
into clean A4 PDFs or JPGs, sized for Indian upload portals.

It is published at **https://arunvrrma.github.io/doc-scanner/**.

> Status: version 1.0.0, the first release. It has been tested in CI on Chromium and WebKit
> and not yet on a full round of real phones; see "Known gaps" below.

## Privacy

- **Your photos never leave this device unless you share them.** All processing happens in
  your browser.
- The page makes no network requests outside its own origin: no analytics, no CDNs, no web
  fonts. A strict Content Security Policy enforces this, and the tests check it.
- Your photos and scans are not stored on the device by the app. The service worker caches
  only the app's own files, so it works offline, and on iPhone and iPad one setting
  remembers that you dismissed the install hint.
- The in-app camera (the viewfinder) is used only while it is open, and it stops when you
  close it or switch away from the app. **Take photo** opens your phone's own camera app, which
  hands the photo to this page like any file you choose.
- The PDFs and JPGs it produces carry no metadata: no PDF Info or XMP, no JPEG EXIF or GPS.
  The file name never includes the original photo's name: it is the preset and the date,
  such as `aadhaar-2026-12-08.pdf` (`-1`, `-2` and so on when a scan makes several JPGs), and
  you can change it before you share or download.
- **Share** hands the file to the app you pick in your phone's share sheet (Drive, Files,
  WhatsApp, Gmail and so on). After that, that app's privacy rules apply. The app has no
  Google Drive or OneDrive connection of its own.
- The preset sources below are plain links. The app never fetches them; they open only if
  you tap them.

## Use

1. **Add one photo per page.**
   - **On a phone or tablet:** tap **Take photo**. Your phone's own camera app opens (the
     `capture` file input), which gives the best quality a phone gives: HDR, night mode and the
     phone's processing are not available to a web page's viewfinder. When you come back, the
     page is added; tap **Take next page** (at the top, and again under the page list) for the
     next one. **Choose photos** adds photos you already have. **Live camera (lower quality)**
     is a small extra that shows a viewfinder inside the app, with a live outline of the
     edges; its photos are lower quality than the camera app's. If it is blocked or missing,
     the app says why and offers to take or choose a photo instead.
   - **On a desktop:** browsers ignore `capture` there (it only opens a plain file picker), so
     **Take photos with the webcam** is the main button and **Take photo** is hidden. Take
     each page, then tap **Done**. **Choose photos** works as everywhere.
   - The app decides between the two with the `(pointer: coarse)` media query: a coarse
     primary pointer (touch) means a phone or tablet.
   - Every added page, however it was added, shows **Edges OK** (confirms the detected
     corners in one tap) and **Adjust** (opens the corner editor, with a magnifier), and with
     two or more to check an **All edges OK** bar. Checking never blocks **Create scan**: an
     unchecked page uses its automatic corners. A page the edge detection was not sure about is
     highlighted with "Not sure about the edges — please check".
   - JPEG and PNG photos work everywhere. HEIC (HEIF) photos open only in browsers that can
     decode them; when one can't be opened, the app says so and suggests saving JPEG instead.
   - Each page is a card: move it earlier or later (or drag it by its grip; with the grip
     focused, the arrow keys, Home and End move it), rotate it, retake it, or delete it (Undo
     brings deleted pages back). Retake opens the camera app on a phone and the webcam on a
     desktop.
   - Tested so far: on Chromium and WebKit with scripted file choosers and, for the live
     camera, Chromium's fake camera. The camera app, its JPEG or HEIC result and the whole
     flow have not been tested on a phone yet (see the owner's test list in
     `docs/milestones.md`).
2. **Pick an upload requirement, a look and a placement.**
   - Looks: Black & white, Greyscale or Colour. All three remove shadows.
   - Placement: Fill page, Keep shape, or ID card size (two cards per A4 sheet, for example
     Aadhaar front and back).
   - Orientation: Portrait, Landscape, or Match photo.
3. **Create scan**. Check or change the file name, then **Share** it straight to another
   app, or **Download** it. Share appears where the browser can share files (and is then
   the main button); Download is always there.

The whole flow works from the keyboard, the controls are labelled for screen readers (automated
checks pass; VoiceOver and TalkBack are not tested yet), and the app follows the system's
light or dark setting (scan previews stay on white).

## Presets

| Preset | Limit | Source |
|---|---|---|
| Aadhaar update | under 2 MB, JPEG/PNG/PDF | [UIDAI FAQ](https://uidai.gov.in/images/doc_update/en/Commonly_Asked_Questions.pdf) |
| Passport Seva | PDF, under 1 MB, all documents together | [Applicant portal SOP](https://www.eoiprague.gov.in/content/SOP_applicant_portal.docx.pdf) |
| NTA (NEET/JEE) certificate | PDF, 50 to 300 KB | [NEET UG 2026 documents](https://www.pw.live/news/neet-ug-2026-registration-documents-required-size-format-nta) |
| Under 500/300/200/100/50 KB, Best quality, Custom | as named | general sizes, not a portal's rule |

Limits were checked in December 2026, and the app shows each preset's source and that date
next to the menu. Portals change them, so check the current notice before you upload.

## Install

Open https://arunvrrma.github.io/doc-scanner/ in the browser and install it so it works
offline.

- **Android (Chrome):** menu → **Install app** (or **Add to Home screen**).
- **iPhone (Safari):** **Share** → **Add to Home Screen**.
- **Windows (Edge):** address bar → **App available** → **Install**.

It needs Chrome or Edge 80 or later, or Safari 16.4 or later (iOS and iPadOS 16.4).

## How size targeting works

- **Black & white PDFs** are stored as 1-bit lossless images, so they stay crisp and small.
  The DPI is lowered step by step (300, 250, 200, and so on) until the file fits.
- **Greyscale and colour** files are JPEG. For each DPI, from high to low, a binary search
  finds the highest JPEG quality that fits. A higher DPI is kept as long as the quality
  stays at 50% or above, because DPI matters more than quality for readable text.
- **Several pages:** the search runs on the first page and estimates the whole file from
  it. Then every other page is made once at the DPI and quality it chose. If the whole
  file still misses the limit, the search runs again with a corrected estimate.
- **Minimum sizes**, such as NTA's 50 KB, are reached first by raising the DPI. Only if
  that isn't enough is the file padded: with PDF comments in a PDF, or JPEG comment
  segments in a JPG.
- KB limits are applied strictly: the maximum uses 1 KB = 1000 bytes, the minimum uses
  1 KB = 1024 bytes, and both keep a small margin.
- The real DPI is written into the JPG header.

## Known gaps in 1.0.0

Version 1.0.0 was released before the planned phone test round. Report problems as issues
on the repository.

- Not yet tested on real phones: the camera app and the JPEG or HEIC it returns, the live
  viewfinder and torch, dragging pages, Share to Drive, Files, WhatsApp and Gmail, install and
  shortcuts, and a 10-page colour scan on a low-memory phone.
- Edge detection was measured on synthetic scenes only. Real accuracy is not known yet; a
  page the app is unsure about is marked "Not sure about the edges".
- VoiceOver and TalkBack have not been tried.
- OCR (searchable PDF), a Hindi interface and saved recent scans are not in 1.0.0.

## Develop

There is no build step: the app is `index.html`, `app.css`, the ES modules in `js/`, the
service worker, the manifest and the icons. `js/main.js` wires up the page and keeps each
page as the original photo plus its corners and rotation. `js/pipeline.worker.js` is a
module worker that decodes, warps, enhances and encodes one page at a time, so a 10-page
scan needs about as much memory as one page. `js/capture.js` runs the camera
viewfinder. The other modules hold the presets, geometry, corner detection, encoders, PDF
writer and size targeting.

Every app file must be listed in `FILES` in `sw.js`, and `VERSION` there must change
whenever an app file changes. CI checks both (`node tests/check-sw.js`), and keeps the app
shell (those files plus `sw.js`) at 100 KB gzipped or less (`node tests/check-size.js`).

Every push to `main` that passes CI is published to GitHub Pages by
`.github/workflows/pages.yml`. It publishes only `sw.js` and the files in its `FILES`, then
runs a smoke test against the live site (`tests/specs/live.spec.js`: offline after a reload,
a scan, no request outside the site's origin). To run it against a copy of the site from the
same commit: `cd tests && LIVE_URL=<url> npm run test:live -- --project=chromium`.

```bash
python3 -m http.server 8765 --bind 127.0.0.1   # then open http://127.0.0.1:8765/
```

Tests live in `tests/` (Playwright, with synthetic fixtures made by
`tests/fixtures/generate.py`, which needs Python with Pillow and NumPy):

```bash
cd tests
npm ci
npx playwright install chromium     # add --with-deps webkit on CI
npm test                            # --project=chromium for Chromium only
                                    # PW_PORT=<port> to serve on a port other than 8765
npm run lint:html
```

The build plan is in [`docs/milestones.md`](docs/milestones.md). Contributor and agent rules
are in [`CLAUDE.md`](CLAUDE.md).

## License

[MIT](LICENSE)
