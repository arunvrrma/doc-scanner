#!/bin/sh
# Fails if the tree contains references that must never be published: private project
# names, private chat or session links, a personal mail domain, or local paths.
# The patterns are written with bracketed letters so that this file does not match itself.
#
# One exception, and only this one: the line in .github/workflows/pages.yml that uses
# GitHub's official Pages upload action, pinned to a full commit SHA. Its name contains one
# of the terms. Any other occurrence, in that file or anywhere else, still fails.
cd "$(dirname "$0")/.." || exit 2
ALLOWED='^\./\.github/workflows/pages\.yml:[0-9]+:[[:space:]]*(- )?uses: actions/upload-pages-arti[f]act@[0-9a-f]{40} # v[0-9]+\.[0-9]+\.[0-9]+$'
hits=$(grep -rniE 'straw[b]erry|claude[.]ai|arti[f]act|out[l]ook|/hom[e]/' . \
    --exclude-dir=node_modules --exclude-dir=.git --exclude=.git --exclude-dir=.fixtures --exclude-dir=.out \
    --exclude-dir=test-results --exclude-dir=playwright-report | grep -vE "$ALLOWED")
if [ -n "$hits" ]; then
  printf '%s\n' "$hits"
  echo "private terms found (see above)" >&2
  exit 1
fi
echo "no private terms found"
