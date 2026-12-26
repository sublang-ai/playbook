# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

before='<before>'

# The folder as it is now, taken as before the work.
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
# Unquoted, to split the observation into its two words.
set -f
set -- $before
[ $# = 2 ] && git cat-file -e "$2^{tree}" || fail 'The observation from before the work cannot be read: start the work anew.'
# The files as "git add --all" would stage them over HEAD, in an index of their own.
# A file that was untracked at the observation starts in that index, under what HEAD holds, and so is taken as it is now also where Git has come to ignore it.
export GIT_INDEX_FILE="$tmp/index"
git diff-tree -r --no-renames --diff-filter=A "$1" "$2" >"$tmp/raw"
LC_ALL=C sed 's/^:[0-7]* \([0-7]*\) [0-9a-f]* \([0-9a-f]*\) A/\1 \2/' "$tmp/raw" >"$tmp/entries"
git update-index --add --index-info <"$tmp/entries"
git read-tree "$(git write-tree)" "$head"
git add --all
tree=$(git write-tree)

paths() { git -c core.quotePath=false diff-tree -r --no-renames --name-only "$2" "$3" >"$tmp/raw" && LC_ALL=C sort "$tmp/raw" >"$tmp/$1"; }
paths was "$1" "$2"
paths since "$2" "$tree"
paths open "$head" "$tree"
paths made "$1" "$head"
# Lost: a file that was uncommitted before the work is not as it was, while HEAD holds of it what it held before the work.
LC_ALL=C comm -12 "$tmp/was" "$tmp/since" >"$tmp/changed"
LC_ALL=C comm -23 "$tmp/changed" "$tmp/made" >"$tmp/lost"
# Left uncommitted: any other file that is uncommitted, unless it was so before the work and is as it was.
LC_ALL=C comm -23 "$tmp/was" "$tmp/since" >"$tmp/kept"
LC_ALL=C comm -23 "$tmp/open" "$tmp/kept" >"$tmp/rest"
LC_ALL=C comm -23 "$tmp/rest" "$tmp/lost" >"$tmp/left"
{
  LC_ALL=C sed 's/^/Lost: /' "$tmp/lost"
  LC_ALL=C sed 's/^/Left uncommitted: /' "$tmp/left"
  [ "$1" != "$head" ] || echo 'There is no new commit.'
  git merge-base --is-ancestor "$1" "$head" || echo "HEAD does not descend from $1."
  [ ! -s "$tmp/lost" ] || echo "A lost file was uncommitted before the work and is not as it was, while HEAD holds of that file what it held before the work. Bring each back from the top folder of the worktree with \"git --literal-pathspecs restore --source=$2 --worktree --\" and the name of the file, written as it is on disk, or commit the file where the work builds on what it held."
} >"$tmp/wrong"
[ ! -s "$tmp/wrong" ] || fail "$(cat "$tmp/wrong")" "Commit the work on top of $1 and leave nothing of it uncommitted."
printf %s "$head"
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
