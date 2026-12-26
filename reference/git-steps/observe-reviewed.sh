# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

reviewed='<evaluated-revision>'

tmp=$(mktemp -d) || { echo 'No temporary folder can be made: make room for one.'; exit 1; }
trap 'rm -rf "$tmp"; exit 1' HUP INT TERM
fail() { printf '%s\n' "$@" >&2; exit 1; }
(
set -e
# The repository is the one this folder is in, whatever the environment names.
unset $(git rev-parse --local-env-vars | sed /CONFIG/d)
top=$(git rev-parse --show-toplevel)
cd "$top"
head=$(git rev-parse -q --verify 'HEAD^{commit}') || fail 'Git can read no commit at HEAD.'
[ "$head" = "$reviewed" ] || fail "HEAD is at $head, not at the commit under review, $reviewed."
# The files as "git add --all" would stage them over HEAD, in an index of their own.
export GIT_INDEX_FILE="$tmp/index"
git read-tree "$head"
git add --all
tree=$(git write-tree)
printf %s "$head $tree"
) 2>"$tmp/said"
code=$?
# What was said of a failure, by Git too, goes whole to standard error, and to standard output as far as a step may keep it.
cat "$tmp/said" >&2
if [ $code = 0 ]; then :
elif [ ! -s "$tmp/said" ]; then echo 'A command failed and did not say why: make room for temporary files.'
elif [ "$(wc -c <"$tmp/said")" -le 8000 ]; then cat "$tmp/said"
else echo '(and more)'; tail -c 8000 "$tmp/said" | LC_ALL=C sed 1d; fi
rm -rf "$tmp"
exit $code
