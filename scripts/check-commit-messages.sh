#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

# Check the commits introduced by base..head (git-9). Requires Bash 3.2 and Git.
set -u
export LC_ALL=C

if [[ $# != 2 || -z $1 || -z $2 ]]; then
  echo "usage: $0 <base> <head>" >&2
  exit 2
fi
shallow=$(git rev-parse --is-shallow-repository) || exit 2
if [[ $shallow != false ]]; then
  echo "Cannot check commit messages with shallow history" >&2
  exit 2
fi

resolve() {
  git rev-parse --verify --quiet --end-of-options "$1^{commit}" || {
    printf 'Cannot resolve commit: %s\n' "$1" >&2
    return 2
  }
}
base=$(resolve "$1") || exit 2
head=$(resolve "$2") || exit 2

role='(coder|reviewer|maintainer)'
model='([A-Za-z][A-Za-z0-9._-]*( [A-Za-z0-9._-]+)*)(\[[A-Za-z0-9]+\])?'
address='<cligent@sublang\.ai>'
unknown="^Co-authored-by: $role $address$"
known="^Co-authored-by: $model \($role\) $address$"
candidate='^[[:space:]]*co-authored-by'

web='https?://([^/?#@[:space:]]+@)?([a-z0-9-]+\.)*'
claude='claude\.ai(:[0-9]+)?/(code|chat|share)'
chat='(chatgpt\.com|chat\.openai\.com)(:[0-9]+)?/(codex|c|share)'
# Require a segment after the route, even when a link is wrapped in Markdown.
session="($web($claude|$chat)|codex://threads)/"'[^][[:space:]/?#<>()"`]'

# Git may parse a lone PR title like "feat: ..." as a trailer.
merge='^Merge pull request #[0-9]+ from [^[:space:]]+'$'\n\n'
merge+='(feat|fix|docs|style|refactor|test|ci|build|perf|chore):'$'[^\n]*\n*$'

reject() {
  printf '%s: %s\n' "$hash" "$line" >&2
  result=1
}

check_messages() {
  result=0
  while read -r -d '' hash first second more &&
        IFS= read -r -d '' message && IFS= read -r -d '' trailers; do
    if [[ -n $second && -z $more && $message =~ $merge ]]; then
      trailers=''
    fi

    # Find candidates anywhere, but enforce exact spelling on the original line.
    shopt -s nocasematch
    while IFS= read -r line; do
      if [[ $line =~ $candidate ]]; then
        shopt -u nocasematch
        # The version digit must precede any bracketed variant.
        [[ $line =~ $unknown || $line =~ $known && ${BASH_REMATCH[1]} == *[0-9]* ]] || reject
        shopt -s nocasematch
      elif [[ $line =~ $session ]]; then
        reject
      fi
    done <<< "$message"
    # Git supplies the original trailer block, including continuation lines.
    # Credits and session links have already been checked in the full message.
    while IFS= read -r line; do
      [[ -z $line || $line =~ $candidate || $line =~ $session ]] || reject
    done <<< "$trailers"
    shopt -u nocasematch
  done
  return "$result"
}

# NUL-delimited fields keep arbitrary multiline messages out of the framing.
git -c trailer.separators=: log --no-show-signature --no-notes -z \
  --format='%H %P%x00%B%x00%(trailers)' "$base..$head" -- | check_messages
status=("${PIPESTATUS[@]}")
[[ ${status[0]} == 0 ]] || exit 2
exit "${status[1]}"
