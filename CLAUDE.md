# Scan to A4: rules for every session

An installable, offline document scanner (a PWA) published from this repository at
`https://arunvrrma.github.io/doc-scanner/`. The plan is in `docs/milestones.md`. Read it and
this file at the start of every session.

## Rules for every session

- **One milestone per session and per pull request.** Branch `m<N>-<slug>` from an
  up-to-date `main`. Open a PR and don't merge it: the owner merges.
- **Work order:** read `docs/milestones.md` and this file, do the milestone, and make its
  acceptance tests pass in CI. Then tick the milestone's boxes in `docs/milestones.md` in the
  same PR and add a dated line under Progress.
- **Privacy is the product:**
  - no network requests outside the app's own origin;
  - no analytics, no CDNs, no fonts from the web;
  - documents never leave the device unless the user shares them.
  - Any change that would break one of these needs the owner's decision first.
- **Commits:**
  - Author and committer use `arunvrrma <42537381+arunvrrma@users.noreply.github.com>`.
    Check `git config user.name` and `git config user.email` before the first commit.
  - No `Claude-Session:` or other trailers that link to private sessions. No
    `Co-Authored-By` lines either.
  - Messages say what changed and why. They never mention other projects.
- **Tests:** synthetic fixtures with fake data only. Never commit real documents, real
  photos or screenshots of real documents.
- **Browser support:** verify it in MDN browser-compat-data or caniuse before relying on an
  API. Don't claim something works on a phone unless it was tested on a phone; list it under
  "Owner to test".
- **Targets:** Android Chrome and iOS Safari (as a home-screen app) are primary. Windows Edge
  is secondary.
- **Keep the repository free of private references:** no personal email, no links to
  private repositories or chats, no local paths. `tests/check-private-terms.sh` checks this
  in CI.

## Layout and conventions

- No build step: native ES modules, with CI checks in place of a build.
- A CSP `<meta>` in `index.html` is the only enforcement GitHub Pages allows. Keep it strict:
  no inline scripts, styles or event-handler attributes.
- `sw.js` has `VERSION` and `FILES`. Every app file must be in `FILES`, and `VERSION` changes
  with any app file change.
- Temporary files stay out of the repository.

## Running things

- WebKit can't run on every dev machine (it needs system libraries). Run it in CI, and
  run Chromium locally: `cd tests && npm test -- --project=chromium`.
- The tests generate their fixtures into `tests/.fixtures/` (git-ignored) with
  `tests/fixtures/generate.py` (Python 3 with Pillow and NumPy).
- `cd tests && npm run lint:html` validates the HTML.
- `cd tests && npx playwright test --project=perf` measures a 10-page scan (time and peak
  renderer memory, against `origin/main`). It is slow, so it has its own project and CI job.
