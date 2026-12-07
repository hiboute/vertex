#!/bin/sh
# Refresh skills/reverse-engineer-anything from a REA checkout.
#
# The skill is authored in the REA repository at
# .agents/skills/reverse-engineer-anything. This bundle ships a copy so the
# mode works in the image without a checkout on disk; run this after the skill
# changes in REA.
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
src=${1:-${REA_CHECKOUT:-}}

if [ -z "$src" ] || [ ! -f "$src/.agents/skills/reverse-engineer-anything/SKILL.md" ]; then
  echo "usage: $0 /path/to/rea-checkout (or set REA_CHECKOUT)" >&2
  exit 2
fi

rm -rf "$here/skills/reverse-engineer-anything"
cp -a "$src/.agents/skills/reverse-engineer-anything" "$here/skills/"
echo "synced reverse-engineer-anything from $src"
