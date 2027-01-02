<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->
<!-- Retired item numbers, never to be used again: review-8, review-14 -->
# review: Review

## Intent

Review the requested committed scope against the intent, criteria, required checks and intended use of the request, with Coder disposing of Reviewer's findings between rounds.
The workflow ends when a Reviewer round leaves no findings, when the third Reviewer round completes, or when one of its commands fails for good.

Roles:

- Coder
- Reviewer

## External Behavior

### review-5

When a direct or nested review receives its ordinary request, `review` shall preserve the complete request as `<caller-input>`.

### review-46

The caller shall supply in the request [[review-5](#review-5)] the intent, scope, criteria, required checks and intended use.

### review-9

`review` shall review in every round [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)] the requested committed scope [[review-5](#review-5)] plus all review-fix commits [[review-2](#review-2)].

### review-6

When a Reviewer round in any round ends with `noFindings` [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)], `review` shall end in the success `done` with verdict `clean`.

### review-7

While the round is the third, when the Reviewer round ends with `readyWithFindings` [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)], `review` shall end in the success `passedWithFindings` with verdict `ready-with-findings`.

### review-21

While the round is the third, when the Reviewer round ends with `hasFindings` [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)], `review` shall end in the success `unsettled` with verdict `blocked`.

### review-11

When `review` ends in a success [[review-6](#review-6)] [[review-7](#review-7)] [[review-21](#review-21)], `review` shall return as its public output the exact record `{verdict,evaluatedRevision,reviewerOutput}` from the last accepted assessment, with `evaluatedRevision` as the commit under review [[review-35](#review-35)] initially read by [[review-28](#review-28)] or supplied by a passed fix check [[review-30](#review-30)] [[review-43](#review-43)] and `reviewerOutput` as produced by that Reviewer round [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)].

### review-22

While the round is the third, when the Reviewer round ends with findings [[review-7](#review-7)] [[review-21](#review-21)], `review` shall start no further disposition, round or approval wait.

### review-23

When `review` ends [[review-6](#review-6)] [[review-7](#review-7)] [[review-21](#review-21)], `review` shall retain no unfinished generation.

### review-24

When reading the commit at HEAD yields no commit [[review-28](#review-28)], `review` shall park as failed with the report "Git can read no commit at HEAD in this folder, and this work needs one. Make a commit, or start in the folder of your repository, then retry."

### review-25

When the observation of the folder refuses [[review-29](#review-29)], `review` shall park as failed with the report "The folder was not observed, so no fix was started. Where the reason below says that HEAD is not at the commit under review, put the branch back at that commit and retry, or ask for a new review, which reviews the commit at HEAD.", then a line break, then the reason printed by this refusal (`<observed>` from `observed` [[review-29](#review-29)]) unchanged.

### review-26

While Coder has already replied to the correction for the disposition [[review-31](#review-31)], when the check of the committed fix refuses again [[review-30](#review-30)], including on any retry, `review` shall park as failed on every such refusal with the report "The check of the committed fix refused it again. Where the reason below is cut, this step's record holds more of it.", then a line break, then the reason printed by this refusal (`<check-result>` from `checkResult` [[review-30](#review-30)]) unchanged.

### review-54

When the check after Coder's rebuttal of every finding refuses [[review-55](#review-55)], `review` shall park as failed with the report "The check after Coder's rebuttal of every finding refused. Where the reason below is cut, this step's record holds more of it.", then a line break, then the reason printed by this refusal (`<rebuttal-check>` from `rebuttalCheck` [[review-55](#review-55)]) unchanged.

### review-27

`review` shall let Boss jump to these steps alone:

- a Reviewer round [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)], only while `<evaluated-revision>` is kept [[review-28](#review-28)] [[review-43](#review-43)] and `<before>` is not [[review-29](#review-29)] [[review-52](#review-52)] [[review-53](#review-53)] [[review-44](#review-44)];
- the disposition step [[review-2](#review-2)], only while `<before>` is kept [[review-29](#review-29)] [[review-52](#review-52)] [[review-53](#review-53)] [[review-44](#review-44)] and no disposition of the current findings has been accepted [[review-42](#review-42)];
- no step from an accepted disposition [[review-2](#review-2)] until its fix check [[review-30](#review-30)] or rebuttal check [[review-55](#review-55)] passes.

## Internal Behavior

### review-28

When a new review starts [[review-5](#review-5)], Captain shall run:

> # The repository is the one this folder is in, whatever the environment names.
> unset $(git rev-parse --local-env-vars | sed /CONFIG/d)
> commit=$(git rev-parse -q --verify 'HEAD^{commit}') ||
>   { echo 'Git can read no commit at HEAD: this work needs one.' >&2; exit 1; }
> printf %s "$commit"

Results:
- `read`: The command exited with status zero. Output shall include `evaluatedRevision: <standard output>`.
- `failed`: The command exited with a nonzero status.

### review-1

When the initial commit at HEAD is read [[review-28](#review-28)] or Boss restarts the first round [[review-27](#review-27)] [[review-40](#review-40)], Captain shall prompt Reviewer:

> Begin the review. Read the commit messages in scope for context and rationale.
>
> The evaluated revision is the commit on the `Commit under review` line. Review the committed scope as it stands at that commit, whatever HEAD has become.
> Use the request and Git history to establish the committed scope. If ambiguity prevents review, ask Boss one specific question before reporting a result. Resume that round with the answer.
> Evaluate the cumulative scope against the requested intent and criteria. Report material issues affecting correctness, behavior or spec quality, including all material instances of a defect in scope. Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request. Where the request is met without what a finding faults, ask for its removal, not its repair. Flag fundamental design flaws when postponing the fix would cost more. For affected specs, check correctness and coherence, appropriate behavioral scope, minimality, organization, @specs/map.md accuracy and @specs/meta.md conformance.
> Check the required verification against its definitions and repository inputs at the evaluated revision. Carry forward a passing result while both match. Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.
> Identify the resolved scope and use stable references for findings. Account for every previous finding against Coder's disposition. A fix or rebuttal settles a finding only when evidence resolves it.
> For each remaining finding, explain its effect on the stated use and the action and evidence that would settle it. Affirm readiness only if the request's use and criteria permit proceeding with every remaining finding. A finding with no stated use or no evidence supporting deferral blocks readiness. Severity labels, counts and repeated rebuttals supply no evidence.
> Report the completed assessment without editing files or committing. Reuse applicable verification from prior runs.
>
> > Original request: <caller-input>
> > Commit under review: <evaluated-revision>

Results:
- `noFindings`: Reviewer reported a complete assessment with every finding settled and passing evidence for all required checks. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.
- `readyWithFindings`: Reviewer reported a complete assessment affirming that every remaining finding permits the stated use and explaining what would settle each. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.
- `hasFindings`: Reviewer reported any other completed assessment with remaining findings. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.

### review-3

When a review fix passes its check [[review-30](#review-30)] or Boss redoes the round following that fix [[review-27](#review-27)] [[review-41](#review-41)], Captain shall prompt Reviewer:

> Review the cumulative committed scope, paying particular attention to the latest review-fix commit and its message.
>
> The evaluated revision is the commit on the `Commit under review` line. Review the committed scope as it stands at that commit, whatever HEAD has become.
> Use the request and Git history to establish the committed scope. If ambiguity prevents review, ask Boss one specific question before reporting a result. Resume that round with the answer.
> Evaluate the cumulative scope against the requested intent and criteria. Report material issues affecting correctness, behavior or spec quality, including all material instances of a defect in scope. Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request. Where the request is met without what a finding faults, ask for its removal, not its repair. Flag fundamental design flaws when postponing the fix would cost more. For affected specs, check correctness and coherence, appropriate behavioral scope, minimality, organization, @specs/map.md accuracy and @specs/meta.md conformance.
> Check the required verification against its definitions and repository inputs at the evaluated revision. Carry forward a passing result while both match. Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.
> Identify the resolved scope and use stable references for findings. Account for every previous finding against Coder's disposition. A fix or rebuttal settles a finding only when evidence resolves it.
> For each remaining finding, explain its effect on the stated use and the action and evidence that would settle it. Affirm readiness only if the request's use and criteria permit proceeding with every remaining finding. A finding with no stated use or no evidence supporting deferral blocks readiness. Severity labels, counts and repeated rebuttals supply no evidence.
> Report the completed assessment without editing files or committing. Reuse applicable verification from prior runs.
>
> > Original request: <caller-input>
> > Commit under review: <evaluated-revision>
>
> > Previous findings: <disposition-findings>
> > Coder output: <coder-output>

Results:
- `noFindings`: Reviewer reported a complete assessment with every finding settled and passing evidence for all required checks. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.
- `readyWithFindings`: Reviewer reported a complete assessment affirming that every remaining finding permits the stated use and explaining what would settle each. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.
- `hasFindings`: Reviewer reported any other completed assessment with remaining findings. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.

### review-4

When the check after Coder rebuts all findings without a commit [[review-2](#review-2)] passes [[review-55](#review-55)] or Boss redoes the round following that rebuttal [[review-27](#review-27)] [[review-41](#review-41)], Captain shall prompt Reviewer:

> Review the same committed scope with Coder's rebuttals in view.
>
> The evaluated revision is the commit on the `Commit under review` line. Review the committed scope as it stands at that commit, whatever HEAD has become.
> Use the request and Git history to establish the committed scope. If ambiguity prevents review, ask Boss one specific question before reporting a result. Resume that round with the answer.
> Evaluate the cumulative scope against the requested intent and criteria. Report material issues affecting correctness, behavior or spec quality, including all material instances of a defect in scope. Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request. Where the request is met without what a finding faults, ask for its removal, not its repair. Flag fundamental design flaws when postponing the fix would cost more. For affected specs, check correctness and coherence, appropriate behavioral scope, minimality, organization, @specs/map.md accuracy and @specs/meta.md conformance.
> Check the required verification against its definitions and repository inputs at the evaluated revision. Carry forward a passing result while both match. Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.
> Identify the resolved scope and use stable references for findings. Account for every previous finding against Coder's disposition. A fix or rebuttal settles a finding only when evidence resolves it.
> For each remaining finding, explain its effect on the stated use and the action and evidence that would settle it. Affirm readiness only if the request's use and criteria permit proceeding with every remaining finding. A finding with no stated use or no evidence supporting deferral blocks readiness. Severity labels, counts and repeated rebuttals supply no evidence.
> Report the completed assessment without editing files or committing. Reuse applicable verification from prior runs.
>
> > Original request: <caller-input>
> > Commit under review: <evaluated-revision>
>
> > Previous findings: <disposition-findings>
> > Coder output: <coder-output>

Results:
- `noFindings`: Reviewer reported a complete assessment with every finding settled and passing evidence for all required checks. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.
- `readyWithFindings`: Reviewer reported a complete assessment affirming that every remaining finding permits the stated use and explaining what would settle each. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.
- `hasFindings`: Reviewer reported any other completed assessment with remaining findings. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.

### review-29

While the round is the first or second, when the Reviewer round ends with `readyWithFindings` or `hasFindings` [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)] or the refused observation is retried [[review-25](#review-25)] [[review-58](#review-58)], Captain shall run:

> reviewed='<evaluated-revision>'
>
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
> [ "$head" = "$reviewed" ] || fail "HEAD is at $head, not at the commit under review, $reviewed."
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

### review-2

When the folder is observed [[review-29](#review-29)] or Boss reenters the disposition step [[review-27](#review-27)] [[review-42](#review-42)], Captain shall prompt Coder:

> Accept or rebut each finding against the request. Rebut any that asks for work beyond it. Fix the root cause of every accepted finding in the simplest reliable way, including other material instances in scope. Prefer a fix that removes a rule, case or check to one that adds one. If fixes keep adding exceptions or patches, replace the design instead. Give concrete evidence for each rebuttal. Keep the resolved scope and every disposition in your report.
> What is uncommitted when you begin was there before you: leave it as it is, or commit it where the work builds on it and name it. When you are done, leave nothing of yours uncommitted. If a fix requires a decision about Boss's changes, ask one question naming the affected paths and alternatives before acting.
> Rerun required checks whose definitions or inputs changed and obtain passing evidence for missing, failed or stale required checks on inputs matching the review-fix commit. Reuse passes whose definitions and inputs still match. Record the procedures and results in the disposition and commit message, with any applicable reference from the request.
> For accepted findings, make one new review-fix commit following @specs/packages/git.md. Explain the changes and verification and credit Coder <coder-llm> and Reviewer <reviewer-llm> as contributors.
> If rebutting every finding, leave the folder as it was, without a file that your checks made or changed, and report the supporting evidence.
> After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.
>
> > Original request: <caller-input>
> > Reviewer findings: <reviewer-output>

Results:
- `committed`: Coder made one new review-fix commit for the accepted findings. Output shall include `coderOutput: <verbatim final text>`.
- `rejectedAll`: Coder rebutted every finding without a commit. Output shall include `coderOutput: <verbatim final text>`.

### review-30

When Coder's disposition is `committed` [[review-2](#review-2)] or Coder has replied to a correction [[review-31](#review-31)] or the refused check is retried [[review-26](#review-26)], Captain shall run:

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

### review-31

While no correction has yet been sent for the disposition, when the check of the committed fix refuses [[review-30](#review-30)], Captain shall prompt Coder:

> The check of this work refused it. Put right what this run left, and nothing else: bring back each file that the reason calls lost, as it was, or commit it where the work builds on what it held; commit what belongs to the work in a new commit; and remove only what you made yourself and the work does not need. Otherwise leave every file you did not make untouched. Start no other work. Then say what you did.
> After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.
>
> > Reason: <check-result>

Results:
- `replied`: Apart from a question, Coder replied, whatever the reply says.

### review-55

When Coder's disposition is `rejectedAll` [[review-2](#review-2)] or the refused rebuttal check is retried [[review-54](#review-54)] [[review-60](#review-60)], Captain shall run:

> before='<before>'
>
> # The folder as it is now, against the observation.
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
> # Unquoted, to split the observation into its two words.
> set -f
> set -- $before
> [ $# = 2 ] && git cat-file -e "$2^{tree}" || fail 'The observation cannot be read: start the work anew.'
> # The files as "git add --all" would stage them over HEAD, in an index of their own.
> # A file that was untracked at the observation starts in that index, under what HEAD holds, and so is taken as it is now also where Git has come to ignore it.
> export GIT_INDEX_FILE="$tmp/index"
> git diff-tree -r --no-renames --diff-filter=A "$1" "$2" >"$tmp/raw"
> LC_ALL=C sed 's/^:[0-7]* \([0-7]*\) [0-9a-f]* \([0-9a-f]*\) A/\1 \2/' "$tmp/raw" >"$tmp/entries"
> git update-index --add --index-info <"$tmp/entries"
> git read-tree "$(git write-tree)" "$head"
> git add --all
> tree=$(git write-tree)
> git -c core.quotePath=false diff-tree -r --no-renames --name-only "$2" "$tree" >"$tmp/raw"
> {
>   LC_ALL=C sed 's/^/Changed: /' "$tmp/raw"
>   [ "$1" = "$head" ] || echo "HEAD is at $head and was at $1."
>   [ ! -s "$tmp/raw" ] || echo "A changed file that was there before comes back as it was, from the top folder of the worktree, with \"git --literal-pathspecs restore --source=$2 --worktree --\" and the name of the file, written as it is on disk. A changed file that was not there before is new."
> } >"$tmp/wrong"
> [ ! -s "$tmp/wrong" ] || fail "$(cat "$tmp/wrong")" 'Nothing was to change: put the folder back as it was.'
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
- `passed`: The command exited with status zero. Output shall include `rebuttalCheck: <standard output>`.
- `refused`: The command exited with a nonzero status. Output shall include `rebuttalCheck: <standard output>`.

### review-32

`review` shall base the outcome of each Reviewer round [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)] on the report and the request [[review-5](#review-5)].

### review-33

`review` shall let a progress report, status update or promise of later work support no outcome of a Reviewer round [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)].

### review-20

`review` shall let finding numbering and presentation format determine no verdict of a Reviewer round [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)].

### review-34

`review` shall keep as `reviewerOutput` of each completed assessment [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)] the complete canonical Reviewer text.

### review-35

`review` shall carry as `evaluatedRevision` in the verdict of each completed assessment [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)] the commit kept as `<evaluated-revision>` [[review-28](#review-28)] [[review-43](#review-43)], a full lowercase Git OID, taking no revision from a report.

### review-12

When Reviewer asks Boss a question [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)], `review` shall require a concrete scope ambiguity that prevents the assessment, present the canonical question, and reenter the same Reviewer round on the matching Boss answer.

### review-36

`review` shall keep as `<disposition-findings>` [[review-3](#review-3)] [[review-4](#review-4)] the exact `<reviewer-output>` Coder received for the preceding disposition [[review-2](#review-2)], as produced by the Reviewer round [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)].

### review-56

`review` shall refuse the folder observation [[review-29](#review-29)] unless the commit at HEAD is the commit under review [[review-35](#review-35)].

### review-52

When the folder observation succeeds [[review-29](#review-29)], `review` shall keep `<observed>` as `<before>` for the committed-fix check [[review-30](#review-30)] or the rebuttal check [[review-55](#review-55)].

### review-53

When the folder observation refuses [[review-29](#review-29)], `review` shall keep no `<before>`.

### review-57

When the folder observation refuses [[review-29](#review-29)], `review` shall give Coder no findings [[review-2](#review-2)].

### review-58

When the refused observation [[review-25](#review-25)] is retried, `review` shall run the folder observation [[review-29](#review-29)] again and no step before it.

### review-13

When Coder asks Boss a question in a disposition [[review-2](#review-2)], `review` shall carry the canonical question and reenter the same Coder step on the matching Boss answer.

### review-37

`review` shall send Coder back [[review-31](#review-31)] once for a `committed` disposition [[review-2](#review-2)], on the first refusal of its check [[review-30](#review-30)].

### review-38

When Coder has replied to a correction [[review-31](#review-31)], `review` shall keep `<coder-output>` as that of the disposition [[review-2](#review-2)].

### review-39

When Coder asks Boss a question in a correction [[review-31](#review-31)], `review` shall suspend for Boss and reenter the same step on the matching answer.

### review-59

When the rebuttal check refuses [[review-55](#review-55)], `review` shall start no correction [[review-31](#review-31)].

### review-60

When the refused rebuttal check [[review-54](#review-54)] is retried, `review` shall run this check [[review-55](#review-55)] again and no step before it.

### review-10

`review` shall count rounds as follows:

- a new review starts at round one [[review-1](#review-1)];
- each accepted Coder disposition advances one round [[review-2](#review-2)];
- a correction advances none [[review-31](#review-31)].

### review-40

When Boss interruption restarts the first round [[review-1](#review-1)], `review` shall clear prior round data and keep the request [[review-5](#review-5)] and `<evaluated-revision>` [[review-35](#review-35)].

### review-41

When a later Reviewer round is redone [[review-3](#review-3)] [[review-4](#review-4)], `review` shall keep its number and the preceding disposition with the findings Coder received [[review-36](#review-36)].

### review-42

`review` shall require findings from the current Reviewer round [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)] for reentering the disposition step [[review-2](#review-2)].

### review-43

When the check passes [[review-30](#review-30)], `review` shall replace `<evaluated-revision>` [[review-28](#review-28)] with the commit of the fix kept as `<check-result>` for the next Reviewer round [[review-3](#review-3)].

### review-44

When the check of a fix [[review-30](#review-30)] or of a rebuttal [[review-55](#review-55)] passes, `review` shall discard `<before>` [[review-29](#review-29)] [[review-52](#review-52)].

### review-45

`review` shall keep both `<evaluated-revision>` [[review-28](#review-28)] and `<before>` [[review-29](#review-29)] [[review-52](#review-52)] through a jump [[review-27](#review-27)], an answer [[review-12](#review-12)] [[review-13](#review-13)] [[review-39](#review-39)], a retry [[review-58](#review-58)] [[review-26](#review-26)] [[review-60](#review-60)] and a correction [[review-31](#review-31)], except for the replacement [[review-43](#review-43)] and discard [[review-44](#review-44)].

### review-50

`review` shall take `<evaluated-revision>` from the commit at HEAD [[review-28](#review-28)] only for a new review [[review-5](#review-5)].

### review-51

`review` shall replace `<evaluated-revision>` [[review-28](#review-28)] only on a passed check of a fix [[review-30](#review-30)] [[review-43](#review-43)], keeping it unchanged for the next Reviewer round [[review-4](#review-4)] after the check [[review-55](#review-55)] of a `rejectedAll` disposition [[review-2](#review-2)] passes.

## Verification

### review-15

When a `review` run ends in a success, the run shall show:

- where a Reviewer round leaves no findings, in any round: the end `done` with verdict `clean` [[review-6](#review-6)];
- where the third round affirms readiness with findings remaining: the end `passedWithFindings` with verdict `ready-with-findings` [[review-7](#review-7)];
- where the third round otherwise leaves findings: the end `unsettled` with verdict `blocked` [[review-21](#review-21)];
- in every case: the exact record of verdict, evaluated revision and Reviewer text from the last accepted assessment [[review-11](#review-11)], whose text is the complete Reviewer text [[review-34](#review-34)] and whose revision is the initial commit [[review-28](#review-28)] or the commit from the most recent passed fix check [[review-43](#review-43)], never a revision from a report [[review-35](#review-35)];
- in every case: no unfinished generation retained [[review-23](#review-23)].

### review-16

While Reviewer has reported remaining findings in the first round of a review started with a request [[review-46](#review-46)], when Coder commits a fix that passes its check, a `review` run shall:

- have kept the complete request [[review-5](#review-5)], read the commit at HEAD [[review-28](#review-28)] and prompted Reviewer for the first round with that commit [[review-1](#review-1)];
- have observed the folder [[review-29](#review-29)], kept its output as `<before>` [[review-52](#review-52)] and prompted Coder with the request and Reviewer's findings [[review-2](#review-2)];
- check that the fix is committed [[review-30](#review-30)] and use the printed commit as the evaluated revision [[review-43](#review-43)] without taking the revision anew from HEAD [[review-50](#review-50)], discarding the folder observation [[review-44](#review-44)];
- prompt Reviewer in round two [[review-10](#review-10)] with the findings Coder received [[review-36](#review-36)], Coder's output and the checked commit [[review-3](#review-3)], over the requested scope plus the review-fix commit [[review-9](#review-9)].

### review-17

While Reviewer has reported remaining findings in the first round [[review-1](#review-1)], when the check after Coder rebuts all findings without a commit passes, a `review` run shall:

- have observed the folder [[review-29](#review-29)], kept its output as `<before>` [[review-52](#review-52)] and prompted Coder [[review-2](#review-2)];
- have checked the folder against the observation [[review-55](#review-55)] after the rebuttal [[review-2](#review-2)];
- discard the observation [[review-44](#review-44)] and keep the evaluated revision unchanged [[review-51](#review-51)] without taking the revision anew from HEAD [[review-50](#review-50)];
- prompt Reviewer with that same commit, the findings Coder received [[review-36](#review-36)] and Coder's output [[review-4](#review-4)].

### review-18

While Reviewer has reported remaining findings in each of the first two rounds, when Reviewer reports remaining findings in the third round, a `review` run shall:

- have prompted Reviewer three times [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)] and Coder for a disposition twice [[review-10](#review-10)] [[review-29](#review-29)] [[review-2](#review-2)];
- end with the verdict the third assessment supports [[review-7](#review-7)] [[review-21](#review-21)];
- start no further disposition, round or approval wait [[review-22](#review-22)].

### review-19

When Reviewer replies in a round, a `review` run shall treat the reply as follows:

- a reply that is a progress report, a status update or a promise of later work: no outcome of the round [[review-33](#review-33)];
- replies that differ only in finding numbering or presentation format: the same verdict [[review-20](#review-20)];
- any completed assessment: the outcome that the report and the request support [[review-32](#review-32)].

### review-47

When a command of a `review` run fails, the run shall show:

- where no commit can be read at HEAD: `review` parked as failed with its report [[review-24](#review-24)];
- where the observation of the folder refuses, including when HEAD differs from the commit under review [[review-56](#review-56)]: `review` parked as failed with the message in [[review-25](#review-25)] followed by a line break and that refusal's unchanged standard output [[review-29](#review-29)], no `<before>` kept [[review-53](#review-53)] and no findings given to Coder [[review-57](#review-57)] [[review-2](#review-2)];
- where the check after a rebuttal of every finding refuses: `review` parked as failed with the message in [[review-54](#review-54)] followed by a line break and that refusal's unchanged standard output [[review-55](#review-55)], with no correction [[review-59](#review-59)];
- where the check of a committed fix [[review-30](#review-30)] refuses for the first time, including for a lost change: Coder prompted once with the reason [[review-31](#review-31)] [[review-37](#review-37)], the fix checked again after the reply [[review-30](#review-30)], a passing recheck supplying the commit for Reviewer [[review-43](#review-43)] [[review-3](#review-3)], Coder's output still that of the disposition [[review-38](#review-38)] and the round not advanced [[review-10](#review-10)];
- every further refusal after the correction, including on a retry: `review` parked as failed with the message in [[review-26](#review-26)] followed by a line break and that refusal's unchanged standard output [[review-30](#review-30)].

### review-48

When a player asks Boss a question, a `review` run shall show:

- where Reviewer asks about a scope ambiguity: Boss asked the question and the same Reviewer round resumed with the matching answer [[review-12](#review-12)];
- where Coder asks in a disposition: Boss asked the question and the same Coder step resumed with the matching answer [[review-13](#review-13)];
- where Coder asks in a correction: the run suspended for Boss and the same step resumed with the matching answer [[review-39](#review-39)];
- in every case: the evaluated revision and any retained folder observation kept through the answer [[review-45](#review-45)].

### review-49

When Boss interrupts or redirects a `review` run, the run shall show:

- where the first round is restarted: prior round data cleared and the request and evaluated revision kept [[review-40](#review-40)] without taking the revision anew from HEAD [[review-50](#review-50)];
- where a later Reviewer round is redone: the same round number and the preceding disposition with the findings Coder received [[review-41](#review-41)];
- where the disposition step is reentered without findings from the current Reviewer round: no disposition started [[review-42](#review-42)];
- where Boss jumps to a Reviewer round [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)]: the evaluated revision kept and no folder observation kept [[review-27](#review-27)];
- where Boss jumps to the disposition step [[review-2](#review-2)]: the folder observation kept and no disposition of the current findings accepted [[review-27](#review-27)];
- from acceptance of either disposition [[review-2](#review-2)] until its fix check [[review-30](#review-30)] or rebuttal check [[review-55](#review-55)] passes: no jump available [[review-27](#review-27)], with the evaluated revision and folder observation retained through retries and correction [[review-45](#review-45)].

### review-61

When a refused folder observation or rebuttal check is retried, a `review` run shall show:

- after an observation refusal [[review-25](#review-25)], only the observation [[review-29](#review-29)] repeated without any earlier step [[review-58](#review-58)], using the retained evaluated revision [[review-45](#review-45)];
- after a rebuttal check refusal [[review-54](#review-54)], only the rebuttal check [[review-55](#review-55)] repeated without any earlier step [[review-60](#review-60)], using the retained observation [[review-45](#review-45)].
