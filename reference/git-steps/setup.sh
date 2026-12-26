# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

set -eu
fail() { printf '%s\n' "$1"; printf '%s\n' "$1" >&2; exit 1; }
command -v git >/dev/null || fail 'There is no git program to run, and this work needs Git.'
# The repository is the one this folder is in, whatever the environment names.
unset $(git rev-parse --local-env-vars | sed /CONFIG/d)
git() { command git -c core.hooksPath=/dev/null "$@"; }

# The nearest folder, from this one up, that holds a .git, usable or not.
marked() { [ -e "$root/.git" ] || [ -L "$root/.git" ]; }
root=$(pwd -P)
until marked || [ -z "$root" ]; do root=${root%/*}; done

if marked; then
  # Git passes by one it cannot use and takes the next one up.
  top=$(git rev-parse --show-toplevel) && [ "$top" -ef "${root:-/}" ] ||
    fail "Git cannot use the repository at ${root:-/} as the worktree of this folder."
elif git rev-parse --git-dir >/dev/null 2>&1; then
  fail 'This folder is in a repository without a worktree.'
else
  entries=$(LC_ALL=C ls -Aq) || fail 'The files of this folder cannot be listed.'
  [ -z "$entries" ] ||
    fail 'This folder holds files and is in no Git repository, and this work needs one. If this is the folder for the work, run "git init" in it and list in .gitignore what Git is to leave alone, then retry. If it is not, start in the folder of your project.'
  # An empty folder: a repository made here takes in nothing that was there before.
  git init --quiet --template= || fail 'Git cannot make a repository here.'
fi
if ! commit=$(git rev-parse -q --verify 'HEAD^{commit}'); then
  tree=$(git mktree </dev/null) &&
    commit=$(git -c user.useConfigOnly=true commit-tree --no-gpg-sign -m 'Initialize worktree' "$tree") ||
    fail 'Git cannot make the first commit. Does it have a name and an email to commit with?'
  # The empty old value: only where nothing stands under the branch's name yet.
  branch=$(git symbolic-ref HEAD) && git update-ref "$branch" "$commit" '' ||
    fail 'HEAD names a commit that Git cannot read.'
fi
printf %s "$commit"
