#!/bin/sh
# The automatic part of a story review: one production build of Storybook, then speed, behavior and
# pictures, one after the other (side by side, they would slow each other and the speed would be wrong).
# The build is deleted at the end, even when stopped. Run it in the background: it takes a few minutes.
#
#   review.sh --project DIR (--story ID | --changed)... --out DIR
#             [--exceptions "<vault>/Projects/<YY-MM Name>/Design rules.md"] [--actions FILE.json]
#             [--globals "theme:dark"]... [--width 480]
#
# Every option goes to each script, which reads its own (see perf.mjs, behavior.mjs, pictures.mjs).
# Exit 0 all good, 1 a problem in one of them (its section says which).
here=$(cd "$(dirname "$0")/../.." && pwd)
project=.; prev=
for a in "$@"; do [ "$prev" = --project ] && project=$a; prev=$a; done
tmp=$(mktemp -d "${TMPDIR:-/tmp}/story-review-XXXXXX")
trap 'rm -rf "$tmp"' EXIT
trap 'echo "Stopped: only the sections above were done."; exit 130' INT TERM
(cd "$project" && npx storybook build -o "$tmp" --quiet --disable-telemetry >/dev/null) || { echo "Storybook could not be built."; exit 1; }
status=0
echo "## Speed"; node "$here/story-performance/scripts/perf.mjs" "$@" --static "$tmp"; s=$?
[ $s -ne 0 ] && status=1
echo; echo "## Behavior"; node "$here/story-behavior/scripts/behavior.mjs" "$@" --static "$tmp" || status=1
echo; echo "## Pictures"; node "$here/story-review/scripts/pictures.mjs" "$@" --static "$tmp" || status=1
exit $status
