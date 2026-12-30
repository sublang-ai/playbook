<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->
<!-- Retired item numbers, never to be used again: code-11, code-19, code-31 -->

# code: Code

## Intent

`code` has Coder carry out a coding request in phases of one commit each, either directly or task by task through an IR, and then hands the checked work to one `review`.
It ends with the outcome of that review, or parked as failed when a step refuses.

Roles:

- Coder

## External Behavior

### code-4

The caller shall supply, in a coding request, the work, relevant context and any IR requirement, review criteria, checks and intended use.

### code-29

`code` shall preserve the request [[code-4](#code-4)] as ordinary text on both direct and nested entry.

### code-5

When `review` [[code-3](#code-3)] returns a valid result [[code-18](#code-18)] whose verdict is `clean`, `code` shall complete with `{status:'complete',lastCodeCommit,finalEvaluatedRevision,allReviewsPassed:true}` [[code-20](#code-20)] [[code-42](#code-42)].

### code-51

When [[code-3](#code-3)] ends with a valid result [[code-18](#code-18)] whose verdict is `clean`, `code` shall establish the complete delivery milestone `code`, "Reviewed work committed", identified by `evaluatedRevision`.

### code-32

When `review` [[code-3](#code-3)] returns a valid result [[code-18](#code-18)] whose verdict is `ready-with-findings`, `code` shall end as passed with findings with `{status:'ready-with-findings',lastCodeCommit,finalEvaluatedRevision,reviewerOutput}` [[code-20](#code-20)] [[code-42](#code-42)].

### code-52

When [[code-3](#code-3)] ends with a valid result [[code-18](#code-18)] whose verdict is `ready-with-findings`, `code` shall establish the complete delivery milestone `code`, "Work committed, review findings remain", identified by `evaluatedRevision`.

### code-33

When `review` [[code-3](#code-3)] returns a valid result [[code-18](#code-18)] whose verdict is `blocked`, `code` shall end in failure with `{status:'review-blocked',lastCodeCommit,assessment}` [[code-20](#code-20)], preserving the entire assessment.

### code-6

When `review` [[code-3](#code-3)] returns an unknown verdict or an invalid record [[code-18](#code-18)], or ends in an authored abort or an authored failure, `code` shall end with `{status:'review-failed',lastCodeCommit,error}` [[code-20](#code-20)] and retain this unfinished final for resumption.

### code-7

When the `review` call [[code-3](#code-3)] fails in the control plane, `code` shall park as failed and retain the error.

### code-34

When the setup of the repository [[code-38](#code-38)] ends with `refused`, `code` shall park as failed with the report "The setup of the repository refused.", then a line break, then the reason this refusal printed, `<base-commit>`, unchanged.

### code-35

When the observation of the folder [[code-39](#code-39)] ends with `refused`, `code` shall park as failed with the report "The observation of the folder before the work refused.", then a line break, then the reason this refusal printed, `<observed>`, unchanged.

### code-36

While Coder has already replied to the correction prompt [[code-41](#code-41)] [[code-44](#code-44)] [[code-45](#code-45)], when the check [[code-40](#code-40)] ends with `refused` again, including on any retry, `code` shall park as failed with the report "The check of the committed work refused it again. Where the reason below is cut, this step's record holds more of it.", then a line break, then the reason this refusal printed, `<check-result>`, unchanged.

### code-8

Coder shall end each completed phase [[code-1](#code-1)] [[code-2](#code-2)] with one new commit.

### code-9

`code` shall not rewrite any existing commit.

### code-10

`code` shall leave every review round and every review-fix commit to playbook `review` [[code-3](#code-3)], which owns them.

### code-12

When Boss answers a question that Coder asked in a phase [[code-1](#code-1)] [[code-2](#code-2)], `code` shall resume that same phase.

### code-37

Boss shall jump only to the following phases [[code-43](#code-43)]:

- the first phase [[code-1](#code-1)] only once `<before>` is kept [[code-53](#code-53)];
- the later IR-task phase [[code-2](#code-2)] only once both `<before>` [[code-53](#code-53)] and `<ir-number>` [[code-28](#code-28)] are kept.

## Internal Behavior

### code-38

When a coding request [[code-4](#code-4)] arrives, Captain shall run:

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

### code-39

When the setup of the repository [[code-38](#code-38)] ends with `ready`, Captain shall run:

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

### code-1

When the observation of the folder [[code-39](#code-39)] ends with `observed` [[code-53](#code-53)] or Boss jumps to the first phase [[code-37](#code-37)], Captain shall prompt Coder:

> First determine whether the request starts a new change intent or continues an existing IR with unfinished work.
> If the request may continue an existing IR but does not identify it unambiguously, ask Boss before changing files.
>
> Treat standalone documentation or status maintenance that does not implement an identified unfinished IR task as a new change intent, even when it refers to an IR with no unfinished task.
> Do not invent or reopen an IR task, claim unperformed work complete, or infer an owner decision.
>
> For a new change, create an IR whenever the request requires one, even for a single task. Otherwise implement a one-commit change directly and create an IR for a larger change.
> When creating an IR, add it under @specs/intents, use the fewest tasks the request needs, size each to one commit, and leave implementation to the task phases. Name the required checks in Verification as runnable commands or reproducible procedures.
> For a direct change, update the affected specs and keep @specs/map.md accurate.
> Plan affected spec updates before, with, or after their corresponding code changes, either as standalone IR tasks or as explicit work within related tasks.
>
> Consult @specs/map.md for relevant context and @specs/meta.md for spec requirements, if needed.
>
> Read the identified IR when implementing an IR task. Implement exactly its next unfinished task within the request, in IR order, including corresponding tests or specs, and mark progress and deliverables as applicable.
> Without a task limit, the request covers all unfinished tasks. The final IR task for this run is the last requested task.
> In ordinary prose, identify the task you implemented and name the next unfinished requested task or state that all requested tasks are complete.
> Name any tasks left for later requests separately. Leave those tasks and the IR open.
> Report pending review, owner acceptance and later milestones separately. They count as unfinished work only when assigned to a remaining requested task.
>
> The original request is both the goal and the limit. Unrequested work is a defect, just like missing work.
> Choose the simplest solution that reliably does what was asked. If a design keeps needing exceptions or patches, replace it instead of adding another.
> What is uncommitted when you begin was there before you: leave it as it is, or commit it where the work builds on it and name it. When you are done, leave nothing of yours uncommitted. If scope is genuinely unclear, ask one question naming the affected paths and the alternatives before acting on them.
>
> In a new IR, record the requested obligations and their task assignments. Settle each obligation due in this implementation phase. Record the correction's location or evidence that it already holds in the phase commit, and report each disposition in your final output.
>
> For a direct change, run the applicable checks or explain why none applies. For the final IR task, check every acceptance criterion and execute every test named in Verification, including prose procedures and assertions. Leave owner decisions and later milestones pending until they occur.
> If an IR criterion or test depends on a deferred task and the request does not require it, report it as pending with that task in the final commit and your final output.
> In either phase, also run every required check supplied in the request and retain any supplied IR reference with the verification record. Keep completed IRs closed.
> Fix failures before completing implementation. Count a passing run only when the check and its repository inputs match the intended commit. Isolate those inputs if unrelated local changes could affect the result. For checks and builds the phase does not require you to execute again, reuse reported results only while their inputs are unchanged.
> Record each executed command or procedure and its result in both the final implementation commit message and your final output for REVIEW. Identify the IR in the final IR-task commit.
> If a required Boss answer prevents completion of the current phase or IR task, ask that question and return without committing.
> Preserve permitted uncommitted work for the deferred continuation; do not create a partial or blocker-only commit to meet the one-commit requirement.
> After the answer allows completion, make exactly one phase-owned commit.
> When the phase is complete, make its minimal changes and then one new commit, following @specs/packages/git.md; never amend an existing commit.
> Make the commit message explain concisely what changed and why, including relevant verification.
> Identify every new commit you make.
> After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.
> Credit every AI that contributed to this commit: Coder <coder-llm>.
>
> > Original request: <caller-input>
> > Run results: <run-results>

Results:
- `directImplementation`: Coder completed a new change intent as a direct implementation in one new commit, and the request allows direct implementation. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the phase commit accounts for every obligation due in this phase. The result accounts for every required check on inputs matching the commit; a missing required check, unresolved failure or pass dependent on uncommitted content leaves implementation incomplete and supports no outcome. Exclude a pending IR criterion or test only if the result names the deferred task it depends on and the request does not require the criterion or test. Output shall include `coderOutput: <verbatim final text>`.
- `newIr`: Coder started a new change intent by creating an IR in one new commit. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the requested obligations and their task assignments are recorded, and identifies the created IR. Output shall include `irNumber: <the identified IR, a nonblank string or a nonnegative JSON safe integer>`.
- `moreTasks`: Coder continued an existing IR and implemented its next unfinished requested task in one new commit, and another requested task still has unfinished Coder work. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the phase commit accounts for every obligation due in this phase. The result identifies the IR and the implemented task. Output shall include `irNumber: <the identified IR, a nonblank string or a nonnegative JSON safe integer>` and `irTask: <the implemented task, a nonblank string naming it or a positive JSON safe integer giving its ordinal>`.
- `finalTask`: Coder continued an existing IR and implemented its next unfinished requested task in one new commit, and all requested tasks are complete, even if other IR tasks remain unfinished. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the phase commit accounts for every obligation due in this phase. The result accounts for every required check on inputs matching the commit; a missing required check, unresolved failure or pass dependent on uncommitted content leaves implementation incomplete and supports no outcome. Exclude a pending IR criterion or test only if the result names the deferred task it depends on and the request does not require the criterion or test. The result identifies the IR and the implemented task. Output shall include `coderOutput: <verbatim final text>`, `irNumber: <the identified IR, a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <the implemented task, a nonblank string naming it or a positive JSON safe integer giving its ordinal>`.

### code-2

When the first phase [[code-1](#code-1)] ends with `newIr` or `moreTasks`, a later IR-task phase [[code-2](#code-2)] ends with `moreTasks`, or Boss jumps to the later IR-task phase [[code-37](#code-37)], Captain shall prompt Coder:

> Read the identified IR when implementing an IR task. Implement exactly its next unfinished task within the request, in IR order, including corresponding tests or specs, and mark progress and deliverables as applicable.
> Without a task limit, the request covers all unfinished tasks. The final IR task for this run is the last requested task.
> In ordinary prose, identify the task you implemented and name the next unfinished requested task or state that all requested tasks are complete.
> Name any tasks left for later requests separately. Leave those tasks and the IR open.
> Report pending review, owner acceptance and later milestones separately. They count as unfinished work only when assigned to a remaining requested task.
>
> The earlier phases of this request await the one REVIEW after the last requested task. Do not ask Boss to review or approve them.
>
> The original request is both the goal and the limit. Unrequested work is a defect, just like missing work.
> Choose the simplest solution that reliably does what was asked. If a design keeps needing exceptions or patches, replace it instead of adding another.
> What is uncommitted when you begin was there before you: leave it as it is, or commit it where the work builds on it and name it. When you are done, leave nothing of yours uncommitted. If scope is genuinely unclear, ask one question naming the affected paths and the alternatives before acting on them.
>
> In a new IR, record the requested obligations and their task assignments. Settle each obligation due in this implementation phase. Record the correction's location or evidence that it already holds in the phase commit, and report each disposition in your final output.
>
> For a direct change, run the applicable checks or explain why none applies. For the final IR task, check every acceptance criterion and execute every test named in Verification, including prose procedures and assertions. Leave owner decisions and later milestones pending until they occur.
> If an IR criterion or test depends on a deferred task and the request does not require it, report it as pending with that task in the final commit and your final output.
> In either phase, also run every required check supplied in the request and retain any supplied IR reference with the verification record. Keep completed IRs closed.
> Fix failures before completing implementation. Count a passing run only when the check and its repository inputs match the intended commit. Isolate those inputs if unrelated local changes could affect the result. For checks and builds the phase does not require you to execute again, reuse reported results only while their inputs are unchanged.
> Record each executed command or procedure and its result in both the final implementation commit message and your final output for REVIEW. Identify the IR in the final IR-task commit.
> If a required Boss answer prevents completion of the current phase or IR task, ask that question and return without committing.
> Preserve permitted uncommitted work for the deferred continuation; do not create a partial or blocker-only commit to meet the one-commit requirement.
> After the answer allows completion, make exactly one phase-owned commit.
> When the phase is complete, make its minimal changes and then one new commit, following @specs/packages/git.md; never amend an existing commit.
> Make the commit message explain concisely what changed and why, including relevant verification.
> Identify every new commit you make.
> After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.
> Credit every AI that contributed to this commit: Coder <coder-llm>.
>
> > Original request: <caller-input>
> > IR number: <ir-number>
> > Run results: <run-results>

Results:
- `moreTasks`: Coder implemented the next unfinished requested task of the IR in one new commit, and another requested task still has unfinished Coder work. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the phase commit accounts for every obligation due in this phase. The result identifies the IR and the implemented task. Output shall include `irNumber: <the identified IR, a nonblank string or a nonnegative JSON safe integer>` and `irTask: <the implemented task, a nonblank string naming it or a positive JSON safe integer giving its ordinal>`.
- `finalTask`: Coder implemented the next unfinished requested task of the IR in one new commit, and all requested tasks are complete, even if other IR tasks remain unfinished. Coder's result affirmatively supports this outcome, whatever the presentation format of the reply. A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome. The result establishes that the phase commit accounts for every obligation due in this phase. The result accounts for every required check on inputs matching the commit; a missing required check, unresolved failure or pass dependent on uncommitted content leaves implementation incomplete and supports no outcome. Exclude a pending IR criterion or test only if the result names the deferred task it depends on and the request does not require the criterion or test. The result identifies the IR and the implemented task. Output shall include `coderOutput: <verbatim final text>`, `irNumber: <the identified IR, a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <the implemented task, a nonblank string naming it or a positive JSON safe integer giving its ordinal>`.

### code-40

When the first phase [[code-1](#code-1)] ends with `directImplementation` or `finalTask`, a later IR-task phase [[code-2](#code-2)] ends with `finalTask`, or the correction [[code-41](#code-41)] ends with `replied`, Captain shall run:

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

### code-41

While Coder has not been sent back since the completed phase [[code-44](#code-44)], when the check [[code-40](#code-40)] ends with `refused`, Captain shall prompt Coder:

> The check of this work refused it. Put right what this run left, and nothing else: bring back each file that the reason calls lost, as it was, or commit it where the work builds on what it held; commit what belongs to the work in a new commit; and remove only what you made yourself and the work does not need. Otherwise leave every file you did not make untouched. Start no other work. Then say what you did.
> After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.
>
> > Reason: <check-result>

Results:
- `replied`: Coder replied, whatever the reply says, unless Coder asked Boss a question.

### code-3

When the check [[code-40](#code-40)] ends with `passed`, Captain shall call playbook `review`:

> Review the full requested scope and all phase commits in the cumulative committed state. Check that the implementation fulfills the original intent, preserves required behavior and interfaces, and meets the stated acceptance and review criteria.
> Check that deferred tasks and their IR remain open. Exclude a pending IR criterion or test only if the report names the deferred task it depends on and the request does not require the criterion or test.
> Trace required checks from the request, IR Verification, commit messages and Coder reports. Keep any supplied original IR reference with that evidence. Count a pass only while the check definition and repository inputs match the evaluated revision. Missing, failed or stale required evidence, including a pass dependent on uncommitted inputs, blocks approval.
> When making a review fix, rerun required checks whose definitions or inputs changed and obtain passing evidence for missing, failed or stale checks on inputs matching the fix commit. Record the commands or procedures, results and applicable IR reference in the fix commit and disposition.
> Verify any correction at the commit or revisions specified in the request. Assess remaining findings against the intended use if the original request states one.
>
> > Original intent: <caller-input>
> > Review scope: all requested work, including the commits after <base-commit> up to <check-result>, and the resulting repository state.
> > Coder output: <coder-output>
>
> > IR number: <ir-number>

### code-13

`code` shall run the request [[code-4](#code-4)] in phases [[code-1](#code-1)] [[code-2](#code-2)]:

- a new change starts with an IR when the request requires one or the work needs multiple commits, and otherwise follows one direct implementation phase;
- an existing IR follows one phase per unfinished task covered by the request, in IR order. Without a task limit, the request covers all unfinished tasks. The final IR-task phase completes the last requested task, even if other tasks remain open.

### code-14

When a new-IR or a nonfinal IR-task phase completes [[code-1](#code-1)] [[code-2](#code-2)], `code` shall continue with the next unfinished requested task [[code-2](#code-2)] without a review.

### code-15

`code` shall call `review` [[code-3](#code-3)] once, after the direct phase or the final IR-task phase [[code-1](#code-1)] [[code-2](#code-2)], over the checked work [[code-40](#code-40)].

### code-16

`code` shall wait for the result of the `review` call [[code-3](#code-3)].

### code-17

While the work follows an IR [[code-13](#code-13)], `code` shall additionally input the line `IR number: <ir-number>` in quotes to `review` [[code-3](#code-3)].

### code-18

When the correlated `review` result [[code-3](#code-3)] returns, `code` shall validate it as exactly `{verdict,evaluatedRevision,reviewerOutput}` with a full lowercase Git OID (40 or 64 hexadecimal digits) and a nonblank report.

### code-20

`code` shall take `lastCodeCommit` [[code-5](#code-5)] [[code-32](#code-32)] [[code-33](#code-33)] [[code-6](#code-6)] from the passed check, as `<check-result>` [[code-40](#code-40)], never from Coder's report.

### code-42

`code` shall copy the revision and report of `review` [[code-18](#code-18)] verbatim where returned, as `finalEvaluatedRevision` and `reviewerOutput` [[code-5](#code-5)] [[code-32](#code-32)].

### code-21

`code` shall require affirmative support in Coder's result for each semantic outcome of a phase [[code-1](#code-1)] [[code-2](#code-2)]:

- no continuation after a phase depends on a fixed presentation format of Coder's reply;
- a commit statement alone does not establish semantic completion;
- contradictory or insufficient evidence supports no forced commit outcome;
- a new-IR result must establish that the requested obligations and their task assignments are recorded;
- an implementation result must establish that the phase commit accounts for every obligation due in that phase;
- direct implementation requires that the request allow it;
- a direct or final-task result must account for every required check on inputs matching the commit;
- a pending IR criterion or test is excluded only if the result names the deferred task it depends on and the request does not require the criterion or test;
- a missing required check, unresolved failure or pass dependent on uncommitted content leaves implementation incomplete.

### code-28

When a phase outcome [[code-1](#code-1)] [[code-2](#code-2)] identifies an IR or the implemented task, `code` shall retain the identification the Judge gives:

- the new-IR outcome identifies the created IR, and every IR-task phase, including the first phase for an existing IR, identifies the IR and the implemented task;
- `irNumber` is a nonblank string or a nonnegative JSON safe integer: retain the string verbatim or convert the integer to decimal padded on the left to at least three digits;
- `irTask` is a nonblank string naming the task or a positive JSON safe integer identifying its ordinal: retain the string verbatim or convert the ordinal to unpadded decimal.

### code-53

When the observation [[code-39](#code-39)] succeeds, `code` shall retain `<observed>` as `<before>` for the check [[code-40](#code-40)].

### code-54

When the observation [[code-39](#code-39)] refuses, `code` shall keep no `<before>`.

### code-43

`code` shall keep `<before>` [[code-53](#code-53)] through an answer from Boss [[code-12](#code-12)] [[code-47](#code-47)], a retry, a correction [[code-41](#code-41)] and a jump [[code-37](#code-37)].

### code-55

When a new request [[code-4](#code-4)] arrives, `code` shall discard `<before>` [[code-53](#code-53)] and observe anew [[code-38](#code-38)] [[code-39](#code-39)].

### code-44

`code` shall send Coder back [[code-41](#code-41)] once, on the first refusal of the check [[code-40](#code-40)] after a completed phase [[code-1](#code-1)] [[code-2](#code-2)].

### code-45

`code` shall take the correction [[code-41](#code-41)] to have one outcome apart from a question: Coder replied, whatever the reply says.

### code-46

`code` shall keep `<coder-output>` as that of the phase [[code-1](#code-1)] [[code-2](#code-2)] through a correction [[code-41](#code-41)].

### code-47

When Boss gives the matching answer to a question that Coder asked in the correction [[code-41](#code-41)], `code` shall reenter the correction.

## Verification

### code-22

While Coder completes a new change in one direct implementation phase and the check passes, when `review` returns the verdict `clean`, a `code` run shall:

- make sure of the repository [[code-38](#code-38)] and then observe the folder [[code-39](#code-39)] before it prompts anyone, retaining `<observed>` as `<before>` [[code-53](#code-53)];
- prompt Coder once, for the first phase, with the request the caller supplied [[code-4](#code-4)] preserved as ordinary text [[code-29](#code-29)] [[code-1](#code-1)] [[code-13](#code-13)];
- check the committed work after Coder's one new commit [[code-8](#code-8)] [[code-40](#code-40)];
- call `review` once over the checked work [[code-3](#code-3)] [[code-15](#code-15)], without the IR number line [[code-17](#code-17)], and wait for its result [[code-16](#code-16)];
- return `{status:'complete',lastCodeCommit,finalEvaluatedRevision,allReviewsPassed:true}` [[code-5](#code-5)], with the commit the passed check printed [[code-20](#code-20)] and the revision `review` returned [[code-18](#code-18)] [[code-42](#code-42)];
- establish the complete delivery milestone `code`, "Reviewed work committed", identified by that revision [[code-51](#code-51)].

### code-23

While a new change requires an IR or needs multiple commits, when `review` returns the verdict `clean`, a `code` run shall:

- prompt Coder for the first phase [[code-1](#code-1)] and then once for each IR task in turn [[code-2](#code-2)] [[code-13](#code-13)], with no review between the phases [[code-14](#code-14)];
- check the committed work once the final task is complete [[code-40](#code-40)];
- call `review` once, after the final task [[code-3](#code-3)] [[code-15](#code-15)], with the IR number [[code-17](#code-17)] [[code-28](#code-28)];
- rewrite no existing commit [[code-9](#code-9)] and make no review-fix commit of its own [[code-10](#code-10)].

### code-24

While the request continues an existing IR, when a phase outcome identifies the IR and the implemented task, a `code` run shall retain them by case [[code-28](#code-28)]:

- IR given as the integer 48: retained as `048`;
- task given as the ordinal 2: retained as `2`;
- IR or task given as a nonblank string: retained verbatim;
- in each case, Coder is prompted once per unfinished requested task in IR order, covering all unfinished tasks when no limit is given [[code-1](#code-1)] [[code-2](#code-2)] [[code-13](#code-13)].

### code-25

While Coder has asked Boss a question, when Boss answers, a `code` run shall prompt Coder again by case:

- question asked in the first phase: the first phase again [[code-12](#code-12)] [[code-1](#code-1)];
- question asked in a later IR-task phase: that phase again [[code-12](#code-12)] [[code-2](#code-2)];
- question asked in the correction: the correction again [[code-47](#code-47)] [[code-41](#code-41)];
- in each case, with `<before>` as it was kept [[code-43](#code-43)].

### code-26

While the check has passed, when the `review` call ends otherwise than with the verdict `clean`, a `code` run shall end by case:

- valid result with verdict `ready-with-findings`: `{status:'ready-with-findings',lastCodeCommit,finalEvaluatedRevision,reviewerOutput}` [[code-32](#code-32)], with the revision and report of `review` verbatim [[code-42](#code-42)] and the complete delivery milestone `code`, "Work committed, review findings remain", identified by that revision [[code-52](#code-52)];
- valid result with verdict `blocked`: failure with `{status:'review-blocked',lastCodeCommit,assessment}` and the entire assessment [[code-33](#code-33)];
- unknown verdict, invalid record [[code-18](#code-18)], authored abort or authored failure: `{status:'review-failed',lastCodeCommit,error}`, retained for resumption [[code-6](#code-6)];
- control-plane failure of the call: parked as failed with the error retained [[code-7](#code-7)];
- in each returned case, `lastCodeCommit` is the commit the passed check printed [[code-20](#code-20)].

### code-27

When Coder replies at the end of a phase, a `code` run shall settle the phase outcome by case [[code-21](#code-21)]:

- affirmative support for one semantic outcome, in whatever presentation format: that outcome;
- a commit statement alone, or contradictory or insufficient evidence: no commit outcome;
- another requested task remains unfinished: `moreTasks` [[code-1](#code-1)] [[code-2](#code-2)];
- all requested tasks complete with other IR tasks deferred: `finalTask` with any pending criteria and tests tied to those deferred tasks [[code-1](#code-1)] [[code-2](#code-2)];
- a direct or final-task result with a missing required check, an unresolved failure or a pass dependent on uncommitted content: implementation incomplete.

### code-48

While Coder has completed the direct phase or the final IR-task phase, when the check refuses the work, a `code` run shall proceed by case:

- first refusal: prompt Coder once with the reason [[code-41](#code-41)] [[code-44](#code-44)], take any reply apart from a question as the outcome [[code-45](#code-45)], and check the work again [[code-40](#code-40)];
- check passing after the correction: call `review` with the Coder output of the phase [[code-46](#code-46)] [[code-3](#code-3)];
- every refusal after the correction, including on a retry: park as failed without calling `review` and report "The check of the committed work refused it again. Where the reason below is cut, this step's record holds more of it." followed by a line break and that refusal's unchanged standard output [[code-40](#code-40)] [[code-36](#code-36)].

### code-49

When a command before the first phase refuses, a `code` run shall park as failed without prompting Coder, by case:

- the setup of the repository: "The setup of the repository refused." followed by a line break and that refusal's unchanged standard output [[code-38](#code-38)] [[code-34](#code-34)];
- the observation of the folder: no `<before>` retained [[code-54](#code-54)] and the report "The observation of the folder before the work refused." followed by a line break and that refusal's unchanged standard output [[code-39](#code-39)] [[code-35](#code-35)].

### code-50

When Boss requests a jump, a `code` run shall allow only the following jumps [[code-37](#code-37)], prompting Coder for the selected phase and keeping `<before>` unchanged [[code-43](#code-43)]:

- first phase [[code-1](#code-1)] only with `<before>` retained [[code-53](#code-53)];
- later IR-task phase [[code-2](#code-2)] only with both `<before>` [[code-53](#code-53)] and `<ir-number>` [[code-28](#code-28)] retained.

### code-56

While `<before>` is kept, when a new coding request arrives, a `code` run shall discard the previous observation [[code-55](#code-55)], perform repository setup [[code-38](#code-38)] and, on success, observe the folder anew [[code-39](#code-39)].
