#!/bin/sh
# Fails if the tree contains references that must never be published: private project
# names, private chat or session links, a personal mail domain, or local paths.
# The patterns are written with bracketed letters so that this file does not match itself.
cd "$(dirname "$0")/.." || exit 2
if grep -rniE 'straw[b]erry|claude[.]ai|arti[f]act|out[l]ook|/hom[e]/' . \
    --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.fixtures --exclude-dir=.out \
    --exclude-dir=test-results --exclude-dir=playwright-report; then
  echo "private terms found (see above)" >&2
  exit 1
fi
echo "no private terms found"
