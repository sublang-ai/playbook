<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# decide: Decide

## Intent

`decide` settles a caller's topic as the DRs and spec items it requires: Coder and Reviewer each propose a design independently, Coder synthesizes both proposals into a new commit that a command checks, and `review` assesses the decision.
It ends by returning the reviewed decision, a blocking assessment or a failure of the review, or by parking as failed when a command refuses.

Roles:

- Coder
- Reviewer

## External Behavior

### decide-5

When the caller calls `decide`, the caller shall give a topic.

### decide-25

When the setup of the repository [[decide-21](#decide-21)] ends with `refused`, `decide` shall park as failed and report "The setup of the repository refused.", then a line break, then this refusal's `baseCommit` unchanged.

### decide-26

When the observation of the folder [[decide-22](#decide-22)] ends with `refused`, `decide` shall park as failed and report "The observation of the folder before the work refused.", then a line break, then this refusal's `observed` unchanged.

### decide-27

While a correction [[decide-24](#decide-24)] has followed the completed synthesis [[decide-3](#decide-3)], when the check [[decide-23](#decide-23)] ends with `refused`, `decide` shall park as failed on every such refusal, including on a retry, and report "The check of the committed work refused it again. Where the reason below is cut, this step's record holds more of it.", then a line break, then this refusal's `checkResult` unchanged.

### decide-6

When `review` [[decide-4](#decide-4)] returns a valid assessment [[decide-32](#decide-32)], `decide` shall route by verdict, taking `decideCommit` and `lastDecideCommit` from the passed check [[decide-14](#decide-14)] and copying returned evidence verbatim:

- `clean` succeeds with `{status:'complete',decideCommit,evaluatedRevision}`.
- `ready-with-findings` succeeds with `{status:'ready-with-findings',decideCommit,evaluatedRevision,reviewerOutput}`.
- `blocked` fails with `{status:'review-blocked',lastDecideCommit,assessment}` and the complete assessment.

### decide-37

When [[decide-4](#decide-4)] ends with a valid assessment [[decide-32](#decide-32)] whose verdict is `clean`, `decide` shall establish the complete delivery milestone `decide`, "Reviewed decision committed", identified by `evaluatedRevision`.

### decide-38

When [[decide-4](#decide-4)] ends with a valid assessment [[decide-32](#decide-32)] whose verdict is `ready-with-findings`, `decide` shall establish the complete delivery milestone `decide`, "Decision committed, review findings remain", identified by `evaluatedRevision`.

### decide-7

When `review` [[decide-4](#decide-4)] ends in an authored failure, an abort or invalid output [[decide-32](#decide-32)], `decide` shall return `{status:'review-failed',lastDecideCommit,reviewStatus,error?}`, taking `lastDecideCommit` from the passed check [[decide-14](#decide-14)]:

- `reviewStatus` is `aborted` for an abort and `error` otherwise.
- The return includes a compact error, omitting it for an abort without one.

### decide-8

When the `review` call [[decide-4](#decide-4)] meets a control-plane error, `decide` shall park and retain the error.

### decide-15

`decide` shall keep only the `review-failed` return [[decide-7](#decide-7)] resumable.

## Internal Behavior

### decide-21

When the caller gives a topic for a new call [[decide-5](#decide-5)], Captain shall run:

> set -eu
> fail() { printf '%s\n' "$1"; printf '%s\n' "$1" >&2; exit 1; }
> command -v git >/dev/null || fail 'There is no git program to run, and this work needs Git.'
> # The repository is the one this folder is in, whatever the environment names.
> unset $(git rev-parse --local-env-vars | sed /CONFIG/d)
> git() { command git -c core.hooksPath=/dev/null "$@"; }
>
> # The nearest folder, from this one up, that holds a .git, usable or not.
> marked() { [ -e "$root/.git" ] || [ -L "$root/.git" ]; }
> root=$(pwd -P)
> until marked || [ -z "$root" ]; do root=${root%/*}; done
>
> if marked; then
>   # Git passes by one it cannot use and takes the next one up.
>   top=$(git rev-parse --show-toplevel) && [ "$top" -ef "${root:-/}" ] ||
>     fail "Git cannot use the repository at ${root:-/} as the worktree of this folder."
> elif git rev-parse --git-dir >/dev/null 2>&1; then
>   fail 'This folder is in a repository without a worktree.'
> else
>   entries=$(LC_ALL=C ls -Aq) || fail 'The files of this folder cannot be listed.'
>   [ -z "$entries" ] ||
>     fail 'This folder holds files and is in no Git repository, and this work needs one. If this is the folder for the work, run "git init" in it and list in .gitignore what Git is to leave alone, then retry. If it is not, start in the folder of your project.'
>   # An empty folder: a repository made here takes in nothing that was there before.
>   git init --quiet --template= || fail 'Git cannot make a repository here.'
> fi
> if ! commit=$(git rev-parse -q --verify 'HEAD^{commit}'); then
>   tree=$(git mktree </dev/null) &&
>     commit=$(git -c user.useConfigOnly=true commit-tree --no-gpg-sign -m 'Initialize worktree' "$tree") ||
>     fail 'Git cannot make the first commit. Does it have a name and an email to commit with?'
>   # The empty old value: only where nothing stands under the branch's name yet.
>   branch=$(git symbolic-ref HEAD) && git update-ref "$branch" "$commit" '' ||
>     fail 'HEAD names a commit that Git cannot read.'
> fi
> printf %s "$commit"

Results:
- `ready`: The command exited with status zero. Output shall include `baseCommit: <standard output>`.
- `refused`: The command exited with a nonzero status. Output shall include `baseCommit: <standard output>`.

### decide-22

When the setup of the repository [[decide-21](#decide-21)] ends with `ready`, Captain shall run:

> tmp=$(mktemp -d) || { echo 'No temporary folder can be made: make room for one.'; exit 1; }
> trap 'rm -rf "$tmp"; exit 1' HUP INT TERM
> fail() { printf '%s\n' "$@" >&2; exit 1; }
> (
> set -e
> # The repository is the one this folder is in, whatever the environment names.
> unset $(git rev-parse --local-env-vars | sed /CONFIG/d)
> top=$(git rev-parse --show-toplevel)
> cd "$top"
> head=$(git rev-parse -q --verify 'HEAD^{commit}') || fail 'Git can read no commit at HEAD.'
> # The files as "git add --all" would stage them over HEAD, in an index of their own.
> export GIT_INDEX_FILE="$tmp/index"
> git read-tree "$head"
> git add --all
> tree=$(git write-tree)
> printf %s "$head $tree"
> ) 2>"$tmp/said"
> code=$?
> # What was said of a failure, by Git too, goes whole to standard error, and to standard output as far as a step may keep it.
> cat "$tmp/said" >&2
> if [ $code = 0 ]; then :
> elif [ ! -s "$tmp/said" ]; then echo 'A command failed and did not say why: make room for temporary files.'
> elif [ "$(wc -c <"$tmp/said")" -le 8000 ]; then cat "$tmp/said"
> else echo '(and more)'; tail -c 8000 "$tmp/said" | LC_ALL=C sed 1d; fi
> rm -rf "$tmp"
> exit $code

Results:
- `observed`: The command exited with status zero. Output shall include `observed: <standard output>`.
- `refused`: The command exited with a nonzero status. Output shall include `observed: <standard output>`.

### decide-1

Parallel group: independent-proposals

When the observation of the folder [[decide-22](#decide-22)] ends with `observed` [[decide-40](#decide-40)], a Boss interrupt restarts the proposals [[decide-9](#decide-9)], Boss gives a new topic while a question waits [[decide-42](#decide-42)], or Boss jumps to both proposals [[decide-29](#decide-29)], Captain shall relay the complete topic to Coder in quotes and prompt Coder:

> Propose a concise design and identify the necessary spec items or DRs.
> Choose the simplest design that reliably meets the request, and design nothing beyond it.
> If each caller or case needs its own exception, replace the underlying design and remove the exceptions.
> Consult @specs/map.md and @specs/meta.md as needed.
> Do not change any files.
>
> > Original topic: <caller-topic>

Results:
- `proposed`: Coder gave a complete design proposal; only a complete design proposal qualifies, and a progress report, status update or promise does not. Output shall include `coderProposal: <verbatim final text>`.

### decide-2

Parallel group: independent-proposals

When the observation of the folder [[decide-22](#decide-22)] ends with `observed` [[decide-40](#decide-40)], a Boss interrupt restarts the proposals [[decide-9](#decide-9)], Boss gives a new topic while a question waits [[decide-42](#decide-42)], or Boss jumps to both proposals [[decide-29](#decide-29)], Captain shall relay the complete topic to Reviewer in quotes and prompt Reviewer:

> Propose a concise design and identify the necessary spec items or DRs.
> Choose the simplest design that reliably meets the request, and design nothing beyond it.
> If each caller or case needs its own exception, replace the underlying design and remove the exceptions.
> Consult @specs/map.md and @specs/meta.md as needed.
> Do not change any files.
>
> > Original topic: <caller-topic>

Results:
- `proposed`: Reviewer gave a complete design proposal; only a complete design proposal qualifies, and a progress report, status update or promise does not. Output shall include `reviewerProposal: <verbatim final text>`.

### decide-3

When both proposals are complete [[decide-1](#decide-1)] [[decide-2](#decide-2)] or Boss jumps to the synthesis [[decide-29](#decide-29)], Captain shall prompt Coder:

> Synthesize your independent proposal with Reviewer's proposal below.
> Use the sound, essential parts to write only the DRs and spec items the topic requires.
> Choose the simplest design that reliably meets the request, and design nothing beyond it.
> If each caller or case needs its own exception, replace the underlying design and remove the exceptions.
> Follow @specs/meta.md and update @specs/map.md when needed.
> Do not change code or implement the design.
> What is uncommitted when you begin was there before you: leave it as it is, or commit it where the work builds on it and name it. When you are done, leave nothing of yours uncommitted.
>
> Make one new commit following @specs/packages/git.md. Explain what changed and why, and identify the commit.
> After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.
> Credit every AI that contributed to this commit: Coder <coder-llm> and Reviewer <reviewer-llm>, whose proposal it carries.
>
> > Original topic: <caller-topic>
> > Reviewer's independent proposal: <reviewer-proposal>

Results:
- `synthesized`: Coder completed the synthesis. Output shall include `coderOutput: <verbatim final text>`.

### decide-23

When the synthesis [[decide-3](#decide-3)] or a correction [[decide-24](#decide-24)] is complete, Captain shall run:

> before='<before>'
>
> # The folder as it is now, taken as before the work.
> tmp=$(mktemp -d) || { echo 'No temporary folder can be made: make room for one.'; exit 1; }
> trap 'rm -rf "$tmp"; exit 1' HUP INT TERM
> fail() { printf '%s\n' "$@" >&2; exit 1; }
> (
> set -e
> # The repository is the one this folder is in, whatever the environment names.
> unset $(git rev-parse --local-env-vars | sed /CONFIG/d)
> top=$(git rev-parse --show-toplevel)
> cd "$top"
> head=$(git rev-parse -q --verify 'HEAD^{commit}') || fail 'Git can read no commit at HEAD.'
> # Unquoted, to split the observation into its two words.
> set -f
> set -- $before
> [ $# = 2 ] && git cat-file -e "$2^{tree}" || fail 'The observation from before the work cannot be read: start the work anew.'
> # The files as "git add --all" would stage them over HEAD, in an index of their own.
> # A file that was untracked at the observation starts in that index, under what HEAD holds, and so is taken as it is now also where Git has come to ignore it.
> export GIT_INDEX_FILE="$tmp/index"
> git diff-tree -r --no-renames --diff-filter=A "$1" "$2" >"$tmp/raw"
> LC_ALL=C sed 's/^:[0-7]* \([0-7]*\) [0-9a-f]* \([0-9a-f]*\) A/\1 \2/' "$tmp/raw" >"$tmp/entries"
> git update-index --add --index-info <"$tmp/entries"
> git read-tree "$(git write-tree)" "$head"
> git add --all
> tree=$(git write-tree)
>
> paths() { git -c core.quotePath=false diff-tree -r --no-renames --name-only "$2" "$3" >"$tmp/raw" && LC_ALL=C sort "$tmp/raw" >"$tmp/$1"; }
> paths was "$1" "$2"
> paths since "$2" "$tree"
> paths open "$head" "$tree"
> paths made "$1" "$head"
> # Lost: a file that was uncommitted before the work is not as it was, while HEAD holds of it what it held before the work.
> LC_ALL=C comm -12 "$tmp/was" "$tmp/since" >"$tmp/changed"
> LC_ALL=C comm -23 "$tmp/changed" "$tmp/made" >"$tmp/lost"
> # Left uncommitted: any other file that is uncommitted, unless it was so before the work and is as it was.
> LC_ALL=C comm -23 "$tmp/was" "$tmp/since" >"$tmp/kept"
> LC_ALL=C comm -23 "$tmp/open" "$tmp/kept" >"$tmp/rest"
> LC_ALL=C comm -23 "$tmp/rest" "$tmp/lost" >"$tmp/left"
> {
>   LC_ALL=C sed 's/^/Lost: /' "$tmp/lost"
>   LC_ALL=C sed 's/^/Left uncommitted: /' "$tmp/left"
>   [ "$1" != "$head" ] || echo 'There is no new commit.'
>   git merge-base --is-ancestor "$1" "$head" || echo "HEAD does not descend from $1."
>   [ ! -s "$tmp/lost" ] || echo "A lost file was uncommitted before the work and is not as it was, while HEAD holds of that file what it held before the work. Bring each back from the top folder of the worktree with \"git --literal-pathspecs restore --source=$2 --worktree --\" and the name of the file, written as it is on disk, or commit the file where the work builds on what it held."
> } >"$tmp/wrong"
> [ ! -s "$tmp/wrong" ] || fail "$(cat "$tmp/wrong")" "Commit the work on top of $1 and leave nothing of it uncommitted."
> printf %s "$head"
> ) 2>"$tmp/said"
> code=$?
> # What was said of a failure, by Git too, goes whole to standard error, and to standard output as far as a step may keep it.
> cat "$tmp/said" >&2
> if [ $code = 0 ]; then :
> elif [ ! -s "$tmp/said" ]; then echo 'A command failed and did not say why: make room for temporary files.'
> elif [ "$(wc -c <"$tmp/said")" -le 8000 ]; then cat "$tmp/said"
> else echo '(and more)'; tail -c 8000 "$tmp/said" | LC_ALL=C sed 1d; fi
> rm -rf "$tmp"
> exit $code

Results:
- `passed`: The command exited with status zero. Output shall include `checkResult: <standard output>`.
- `refused`: The command exited with a nonzero status. Output shall include `checkResult: <standard output>`.

### decide-24

While no correction has followed the completed synthesis [[decide-3](#decide-3)], when the check [[decide-23](#decide-23)] ends with `refused`, Captain shall relay the reason to Coder in quotes and prompt Coder:

> The check of this work refused it. Put right what this run left, and nothing else: bring back each file that the reason calls lost, as it was, or commit it where the work builds on what it held; commit what belongs to the work in a new commit; and remove only what you made yourself and the work does not need. Otherwise leave every file you did not make untouched. Start no other work. Then say what you did.
> After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.
>
> > Reason: <check-result>

Results:
- `replied`: Coder replied, whatever the reply says, except for a question that suspends for Boss.

### decide-4

When the check [[decide-23](#decide-23)] ends with `passed`, Captain shall call playbook `review`:

> Independently assess whether the decision meets the original intent, accounts for the supplied proposal and settles the choices the topic requires and no others.
> Apply any criteria and required checks in the original intent and assess readiness for its stated use, if supplied.
>
> > Original intent: <caller-topic>
> > Review scope: the decision in the commits after <base-commit> up to <check-result>, and the resulting repository state.
> > Coder's independent proposal: <coder-proposal>
> > Coder output: <coder-output>

### decide-10

`decide` shall relay the complete topic to both roles [[decide-1](#decide-1)] [[decide-2](#decide-2)] concurrently and independently.

### decide-11

Neither role's player shall receive the other role's proposal [[decide-1](#decide-1)] [[decide-2](#decide-2)] until both proposals are complete [[decide-12](#decide-12)].

### decide-12

`decide` shall count a proposal [[decide-1](#decide-1)] [[decide-2](#decide-2)] as complete only when it is a complete design proposal: a progress report, status update or promise does not qualify.

### decide-9

When Boss interrupts during the proposals [[decide-1](#decide-1)] [[decide-2](#decide-2)], `decide` shall restart both independently [[decide-11](#decide-11)] on the same new topic.

### decide-40

When the observation of the folder [[decide-22](#decide-22)] succeeds, `decide` shall keep `<observed>` as `<before>` for the check [[decide-23](#decide-23)].

### decide-41

When the observation of the folder [[decide-22](#decide-22)] refuses, `decide` shall keep no `<before>`.

### decide-28

`decide` shall keep `<base-commit>` [[decide-21](#decide-21)] and `<before>` [[decide-40](#decide-40)] through an answer from Boss [[decide-31](#decide-31)], a retry, a correction [[decide-24](#decide-24)] and a jump [[decide-29](#decide-29)].

### decide-42

While a question waits for Boss [[decide-31](#decide-31)], when Boss gives a new topic, `decide` shall restart both proposals [[decide-1](#decide-1)] [[decide-2](#decide-2)] on that topic, keeping `<base-commit>` [[decide-21](#decide-21)] and `<before>` [[decide-40](#decide-40)] and discarding the earlier proposals and synthesis [[decide-3](#decide-3)].

### decide-43

While no question waits for Boss [[decide-31](#decide-31)], when the caller gives a new topic [[decide-5](#decide-5)], `decide` shall start a new call with the repository setup [[decide-21](#decide-21)], discarding the previous `<base-commit>` [[decide-21](#decide-21)] and `<before>` [[decide-40](#decide-40)].

### decide-29

`decide` shall let Boss jump to the proposals together [[decide-1](#decide-1)] [[decide-2](#decide-2)] or, once both are complete, to the synthesis alone [[decide-3](#decide-3)], and only once `<before>` is kept [[decide-40](#decide-40)].

### decide-13

`decide` shall accept either player's reply [[decide-1](#decide-1)] [[decide-2](#decide-2)] [[decide-3](#decide-3)] [[decide-24](#decide-24)] without a fixed presentation format in deciding what follows it.

### decide-39

When Coder replies to the correction [[decide-24](#decide-24)] with anything other than a question that suspends for Boss [[decide-31](#decide-31)], `decide` shall accept the reply as completing the correction, whatever the reply says.

### decide-30

When Coder replies to a correction [[decide-24](#decide-24)], `decide` shall keep `<coder-output>` as that of the synthesis [[decide-3](#decide-3)].

### decide-31

When Boss answers a pending question, `decide` shall reenter the step that asked it with the matching answer, whether a proposal [[decide-1](#decide-1)] [[decide-2](#decide-2)], the synthesis [[decide-3](#decide-3)] or a correction [[decide-24](#decide-24)].

### decide-33

`decide` shall call `review` [[decide-4](#decide-4)] once.

### decide-32

`decide` shall validate the result of `review` [[decide-4](#decide-4)] as the exact `{verdict,evaluatedRevision,reviewerOutput}` assessment, including a full lowercase Git OID and a nonblank report.

### decide-14

`decide` shall take `decideCommit` and `lastDecideCommit` from the passed check [[decide-23](#decide-23)], as its `checkResult`, never from Coder's report [[decide-3](#decide-3)] [[decide-24](#decide-24)].

## Verification

### decide-16

While both players give complete proposals, Coder completes the synthesis and the check passes, when `review` returns a valid assessment, a `decide` run shall:

- take the caller's topic [[decide-5](#decide-5)], run the setup of the repository [[decide-21](#decide-21)] and then the observation of the folder [[decide-22](#decide-22)], keeping the successful observation as `<before>` [[decide-40](#decide-40)];
- relay the complete topic to Coder and to Reviewer [[decide-1](#decide-1)] [[decide-2](#decide-2)] concurrently and independently [[decide-10](#decide-10)];
- give neither player the other's proposal before both proposals are complete [[decide-11](#decide-11)];
- prompt Coder for the synthesis once both proposals are complete [[decide-3](#decide-3)];
- run the check after the synthesis [[decide-23](#decide-23)];
- call `review` [[decide-4](#decide-4)] once [[decide-33](#decide-33)] and validate its assessment [[decide-32](#decide-32)];
- return by verdict [[decide-6](#decide-6)], with the commit the passed check printed [[decide-14](#decide-14)];
- for `clean`, establish the complete milestone "Reviewed decision committed" identified by `evaluatedRevision` [[decide-37](#decide-37)];
- for `ready-with-findings`, establish the complete milestone "Decision committed, review findings remain" identified by `evaluatedRevision` [[decide-38](#decide-38)].

### decide-17

While one proposal is complete and the other is pending, when Boss interrupts with a new topic, a `decide` run shall prompt Coder and Reviewer again [[decide-1](#decide-1)] [[decide-2](#decide-2)], each with the same new topic and neither with the other's earlier proposal [[decide-9](#decide-9)].

### decide-18

When a player replies, a `decide` run shall treat the reply as follows:

- a proposal reply that is a progress report, a status update or a promise leaves that proposal incomplete and Coder unprompted for the synthesis [[decide-12](#decide-12)];
- replies that differ only in presentation format lead to the same next step [[decide-13](#decide-13)].

### decide-19

When `review` ends in an authored failure, an abort or invalid output, a `decide` run shall return `review-failed` with the commit the passed check printed, the review status and the error where there is one [[decide-7](#decide-7)], and only that return is resumable [[decide-15](#decide-15)].

### decide-20

When the `review` call meets a control-plane error, a `decide` run shall park and retain the error [[decide-8](#decide-8)].

### decide-34

When a command before the proposals refuses, a `decide` run shall prompt neither player and park as failed:

- the setup of the repository refuses: the run parks with the setup report followed by a line break and the unchanged reason printed by the setup [[decide-25](#decide-25)];
- the observation of the folder refuses: the run parks with the observation report followed by a line break and the unchanged reason printed by the observation [[decide-26](#decide-26)] and keeps no `<before>` [[decide-41](#decide-41)].

### decide-35

While Coder has completed the synthesis, when the check first refuses the work, a `decide` run shall:

- relay the reason to Coder with the correction instruction [[decide-24](#decide-24)];
- reenter the correction with the matching answer where Coder's question suspended it for Boss [[decide-31](#decide-31)];
- run the check again [[decide-23](#decide-23)] after any reply other than a question for Boss [[decide-39](#decide-39)];
- call `review` [[decide-4](#decide-4)] with the Coder output of the synthesis where the check passes [[decide-30](#decide-30)];
- on every further refusal, including on a retry, park as failed and report the prescribed text followed by a line break and that refusal's unchanged standard output [[decide-27](#decide-27)].

### decide-36

While `<before>` is kept [[decide-40](#decide-40)], when work resumes, a `decide` run shall:

- keep the same `<base-commit>` and `<before>` through an answer, retry, correction or jump [[decide-28](#decide-28)];
- on a matching answer, reenter the step that asked [[decide-31](#decide-31)];
- on a jump, prompt both roles for proposals together [[decide-1](#decide-1)] [[decide-2](#decide-2)] or, once both are complete, Coder alone for the synthesis [[decide-3](#decide-3)] [[decide-29](#decide-29)].

### decide-44

When the caller gives a new topic [[decide-5](#decide-5)], a `decide` run shall proceed according to whether a question waits for Boss:

- Question waiting — discard the earlier proposals and synthesis, keep `<base-commit>` and `<before>` [[decide-42](#decide-42)] and prompt Coder and Reviewer independently on the new topic [[decide-1](#decide-1)] [[decide-2](#decide-2)] [[decide-10](#decide-10)].
- No question waiting — discard both previous values and begin a new call [[decide-43](#decide-43)] with the repository setup [[decide-21](#decide-21)].
