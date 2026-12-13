#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

# The pre-push check (release-42, DR-095): no conflict marker in the
# tree, then outgoing commit messages, spec lint and the type check —
# what the first CI minute would refuse.

set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

pattern='^(<<<<<<< |=======$|>>>>>>> )'
excluded=(':!scripts/prepush.sh' ':!src/merge-gate.test.ts')
status=0
markers="$(git grep -nE "$pattern" -- "${excluded[@]}")" || status=$?
if [ "$status" -eq 0 ]; then
  echo "prepush: conflict markers left in the tree:" >&2
  printf '%s\n' "$markers" >&2
  exit 1
fi
# git grep exits 1 for no match; anything else is its own failure.
[ "$status" -eq 1 ] || exit "$status"

if [ "$#" -gt 1 ]; then
  echo "usage: npm run prepush -- [<base>]" >&2
  exit 2
fi
if [ "$#" -eq 1 ]; then
  base="$1"
else
  branch="$(git symbolic-ref --quiet --short HEAD)" || branch=''
  base='refs/remotes/origin/main'
  if [ -n "$branch" ] && git show-ref --verify --quiet "refs/remotes/origin/$branch"; then
    base="refs/remotes/origin/$branch"
  fi
fi
echo "prepush: checking commit messages in $base..HEAD"
node scripts/artifact-policy.mjs commit-range "$base" HEAD

PATH="$root/node_modules/.bin:$PATH"
echo "prepush: spex lint"
spex lint
tsc --noEmit
echo "prepush: clean"
