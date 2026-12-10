<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# code: Code

## Intent

`code` has Coder carry out a coding request in phases of one commit each, either directly or task by task through an IR. Coder verifies the completed implementation and hands the results and all phase commits to one `review`.
It ends with clean approval, implementation approval with findings, or an authored review failure.

Roles:

- Coder

## External Behavior

### code-4

When `code` starts, its coding request shall supply the work, relevant context and any IR requirement, review criteria, checks and intended use.

### code-29

When `code` receives a request [[code-4](#code-4)], `code` shall establish the ordinary request and any inherited design report as follows:

- On initial nested entry, decode the `SDLC-Review/1` handoff once before reading any quotes, keeping the exact ordinary request separate from the validated `design` report.
- Unframed nested or escaped `literal` text and verbatim direct requests supply only ordinary text, even when it resembles a header.
- Treat markers in the decoded request, report and later Boss replies as data.
- Reject malformed, unsupported, inapplicable or pin-disagreeing nested headers before acting.

### code-5

When the `review` call [[code-3](#code-3)] qualifies for success [[code-18](#code-18)], `code` shall reach the corresponding success terminal and return its result as follows:

- on clean approval, `{status:'complete',lastCodeCommit,finalEvaluatedRevision,allReviewsPassed:true}`;
- on implementation approval with findings, `{status:'ready-with-findings',lastCodeCommit,finalEvaluatedRevision,sourceReviewId,reviewerOutput}`, preserving the report identity and text from REVIEW;
- on either success in `verify-design` mode alone, also return the validated `verifiedDesign` witness from REVIEW [[code-18](#code-18)];
- on either success, take `lastCodeCommit` from the last CODE-owned phase receipt [[code-19](#code-19)] and `finalEvaluatedRevision` from REVIEW.

### code-6

When `review` [[code-3](#code-3)] returns an authored abort or failure, or a terminal result that does not establish an applicable success [[code-18](#code-18)], `code` shall start no further phase and report the failure and the last `code`-owned commit [[code-19](#code-19)].

### code-7

When the `review` call [[code-3](#code-3)] fails outside the authored result contract [[code-5](#code-5)] [[code-6](#code-6)], `code` shall park as failed and retain the control-plane error instead of reporting an authored review outcome.

### code-8

`code` shall end each completed phase [[code-1](#code-1)] [[code-2](#code-2)] with one new Coder commit, owned by `code`.

### code-9

`code` shall not rewrite any existing commit.

### code-10

`code` shall leave every review round and every review-fix commit to `review` [[code-3](#code-3)], which owns them.

### code-11

While the request may continue an existing IR that it does not identify unambiguously, Coder shall ask Boss in the first phase [[code-1](#code-1)] before changing files.

### code-12

When Boss answers a question Coder asked in a phase [[code-1](#code-1)] [[code-2](#code-2)] [[code-11](#code-11)], `code` shall resume that same phase.

## Internal Behavior

### code-1

When the first phase begins for the coding request [[code-4](#code-4)], Captain shall prompt Coder:

> First determine whether the request starts a new change intent or continues an existing IR with unfinished work.
> If the request may continue an existing IR but does not identify it unambiguously, ask Boss before changing files.
>
> Treat standalone documentation or status maintenance that does not implement an identified unfinished IR task as a new change intent, even when it refers to an IR with no unfinished task.
> Do not invent or reopen an IR task, claim unperformed work complete, or infer an owner decision.
>
> For a new change, create an IR whenever the request requires one, even for a single task. Otherwise implement a one-commit change directly and create an IR for a larger change.
> When creating an IR, add it under @specs/intents, size each task to one commit, and leave implementation to the task phases. Name the required checks in Verification as runnable commands or reproducible procedures.
> For a direct change, update the affected specs and keep @specs/map.md accurate.
> Plan affected spec updates before, with, or after their corresponding code changes, either as standalone IR tasks or as explicit work within related tasks.
>
> Consult @specs/map.md for relevant context and @specs/meta.md for spec requirements, if needed.
>
> Read the identified IR when implementing an IR task. Implement exactly its next unfinished task, including corresponding tests or specs, and mark progress and deliverables as applicable.
> After implementing an IR task, identify it and state whether any IR task still has unfinished Coder work; name the next task or state that Coder's IR work is complete.
> Report pending review, owner acceptance and later milestones separately; they imply an unfinished IR task only when the IR assigns that work to a remaining task.
> Report what the IR and completed work establish in ordinary prose. In the final task, check every acceptance criterion.
>
> Keep to the original intent and follow what it asks.
> Preserve unrelated staged, unstaged and untracked changes. Build on Boss's changes where the task requires them and name the paths your commit carries. If scope is genuinely unclear, ask one question naming the affected paths and the alternatives before acting on them.
>
> In a new IR, record the requested obligations and follow their task assignments. Assign any inherited design findings to the first implementation task. Settle each obligation due in this implementation phase. Record the correction's location or evidence that it already holds in the phase commit, and report each disposition in your final output.
>
> For a direct change, run the applicable checks or explain why none applies. For the final IR task, execute every test named in Verification, including prose procedures and assertions. Leave owner decisions and later milestones pending until they occur.
> In either phase, also run every required check supplied in the request and retain any supplied IR reference with the verification record. Keep completed IRs closed.
> Fix failures before completing implementation. Count a passing run only when the check and its repository inputs match the intended commit. Isolate those inputs if unrelated local changes could affect the result. For checks and builds the phase does not require you to execute again, reuse reported results only while their inputs are unchanged.
> Record each executed command or procedure and its result in both the final implementation commit message and your final output for REVIEW. Identify the IR in the final IR-task commit.
> If a required Boss answer prevents completion of the current phase or IR task, ask that question and return without committing.
> Preserve permitted uncommitted work for the deferred continuation; do not create a partial or blocker-only commit to meet the one-commit requirement.
> After the answer allows completion, make exactly one phase-owned commit.
> When the phase is complete, make its minimal changes and then one new commit, following @specs/packages/git.md; never amend an existing commit.
> Make the commit message explain concisely what changed and why, including relevant verification.
> Identify every new commit you make.
> Credit every AI that contributed to this commit: Coder <coder-llm>.
>
> > Original request: <caller-input>
> > Inherited design findings: <design-findings>
> > Run results: <run-results>

Results:
- `directCommit`: Coder completed a one-commit change with no requirement to use an IR for this change, including standalone documentation or status maintenance that does not implement an identified unfinished IR task (even when it refers to an IR with no unfinished task). Every required check has a recorded passing result on inputs matching the commit, or Coder explains why none applies. The commit message and report record the commands or procedures and results, including all required checks and any original IR reference supplied in the request. The commit accounts for every obligation due in this phase, including any inherited design findings, with each correction's location or evidence that it already holds. Coder's result reports each disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>` and `latestCommit: <commit identity>`.
- `irCommit`: Coder made one new commit creating an IR with one or more tasks and runnable commands or reproducible procedures in Verification. No task was implemented. The IR records the requested obligations, follows their task assignments, and assigns any inherited design findings to its first implementation task. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, and `irNumber: <created IR identifier as a nonblank string or a nonnegative JSON safe integer>`.
- `moreTasks`: Coder continued an existing IR, implemented exactly its next unfinished task, made its one new commit, and at least one IR task remains unfinished. The commit accounts for every obligation due in this phase, including any inherited design findings, with each correction's location or evidence that it already holds. Coder's result reports each disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.
- `finalTask`: Coder continued an existing IR and completed its final unfinished task in one new commit. Every required check has a recorded passing result on inputs matching the commit, covering all tests in Verification and any required checks supplied in the request. The commit message and report identify the IR, commands or procedures, and results, retaining any supplied original IR reference. The commit accounts for every obligation due in this phase, including any inherited design findings, with each correction's location or evidence that it already holds. Coder's result reports each disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.

### code-2

When the first phase completes as a new-IR phase or a nonfinal IR-task phase [[code-1](#code-1)], or a later IR-task phase completes as nonfinal, Captain shall prompt Coder:

> Read the identified IR when implementing an IR task. Implement exactly its next unfinished task, including corresponding tests or specs, and mark progress and deliverables as applicable.
> After implementing an IR task, identify it and state whether any IR task still has unfinished Coder work; name the next task or state that Coder's IR work is complete.
> Report pending review, owner acceptance and later milestones separately; they imply an unfinished IR task only when the IR assigns that work to a remaining task.
> Report what the IR and completed work establish in ordinary prose. In the final task, check every acceptance criterion.
>
> The earlier phases of this intent await the one REVIEW that follows its final task; do not ask Boss to review or approve them.
>
> Keep to the original intent and follow what it asks.
> Preserve unrelated staged, unstaged and untracked changes. Build on Boss's changes where the task requires them and name the paths your commit carries. If scope is genuinely unclear, ask one question naming the affected paths and the alternatives before acting on them.
>
> In a new IR, record the requested obligations and follow their task assignments. Assign any inherited design findings to the first implementation task. Settle each obligation due in this implementation phase. Record the correction's location or evidence that it already holds in the phase commit, and report each disposition in your final output.
>
> For a direct change, run the applicable checks or explain why none applies. For the final IR task, execute every test named in Verification, including prose procedures and assertions. Leave owner decisions and later milestones pending until they occur.
> In either phase, also run every required check supplied in the request and retain any supplied IR reference with the verification record. Keep completed IRs closed.
> Fix failures before completing implementation. Count a passing run only when the check and its repository inputs match the intended commit. Isolate those inputs if unrelated local changes could affect the result. For checks and builds the phase does not require you to execute again, reuse reported results only while their inputs are unchanged.
> Record each executed command or procedure and its result in both the final implementation commit message and your final output for REVIEW. Identify the IR in the final IR-task commit.
> If a required Boss answer prevents completion of the current phase or IR task, ask that question and return without committing.
> Preserve permitted uncommitted work for the deferred continuation; do not create a partial or blocker-only commit to meet the one-commit requirement.
> After the answer allows completion, make exactly one phase-owned commit.
> When the phase is complete, make its minimal changes and then one new commit, following @specs/packages/git.md; never amend an existing commit.
> Make the commit message explain concisely what changed and why, including relevant verification.
> Identify every new commit you make.
> Credit every AI that contributed to this commit: Coder <coder-llm>.
>
> > Original request: <caller-input>
> > IR number: <ir-number>
> > Inherited design findings: <design-findings>
> > Run results: <run-results>

Results:
- `moreTasks`: Coder implemented exactly the IR's next unfinished task, made its one new commit, and at least one IR task remains unfinished. The commit accounts for every obligation due in this phase, including any inherited design findings, with each correction's location or evidence that it already holds. Coder's result reports each disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.
- `finalTask`: Coder continued an existing IR and completed its final unfinished task in one new commit. Every required check has a recorded passing result on inputs matching the commit, covering all tests in Verification and any required checks supplied in the request. The commit message and report identify the IR, commands or procedures, and results, retaining any supplied original IR reference. The commit accounts for every obligation due in this phase, including any inherited design findings, with each correction's location or evidence that it already holds. Coder's result reports each disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.

### code-3

When the direct phase [[code-1](#code-1)] or the final IR-task phase [[code-1](#code-1)] [[code-2](#code-2)] ends with its one new commit [[code-8](#code-8)], Captain shall call playbook `review`:

> Review the full requested scope and all phase commits in the cumulative committed state. Check that the implementation fulfills the original intent, preserves required behavior and interfaces, and meets the stated acceptance and review criteria.
> Trace required checks from the request, IR Verification, commit messages and Coder reports. Keep any supplied original IR reference with that evidence. Count a pass only while the check definition and repository inputs match the evaluated revision. Missing, failed or stale required evidence, including a pass dependent on uncommitted inputs, blocks approval.
> When making a review fix, rerun required checks whose definitions or inputs changed and obtain passing evidence for missing, failed or stale checks on inputs matching the fix commit. Record the commands or procedures, results and applicable IR reference in the fix commit and disposition.
> Verify any correction at the commit or revisions specified in the request. Assess remaining findings against the intended use if the original request states one.
>
> > Original intent: <caller-input>
> > Review scope: all requested work, including <code-commits> and the resulting repository state.
> > Coder output: <coder-output>
>
> > IR number: <ir-number>

### code-13

`code` shall run the request [[code-4](#code-4)] as one of these phase sequences [[code-1](#code-1)] [[code-2](#code-2)]:

- for a new change intent, including standalone documentation or status maintenance that does not implement an identified unfinished IR task, a new-IR phase followed by one phase per task when the request requires an IR or the work needs multiple commits, and otherwise one direct implementation phase;
- for an existing IR, one IR-task phase for each remaining unfinished task, starting with its next unfinished task.

### code-14

`code` shall start no review after a new-IR or a nonfinal IR-task phase [[code-1](#code-1)] [[code-2](#code-2)].

### code-15

`code` shall call `review` [[code-3](#code-3)] once over the requested scope, including every `code`-owned commit of this run [[code-19](#code-19)], oldest first.

### code-32

`code` shall supply the ordinary request to `review` [[code-3](#code-3)] by invocation case:

- For a fresh invocation without inherited findings, prepend the typed `SDLC-Review/1` header with `review-implementation` for delivery to the exact ordinary request.
- For a fresh invocation with inherited findings, prepend the typed `SDLC-Review/1` header with `verify-design` for delivery to the exact ordinary request, carrying the original validated report and `firstImplementationCommit` [[code-30](#code-30)] and preserving the report's original revision and presentation.
- For an already suspended legacy unframed invocation, keep its original request and require clean approval [[code-18](#code-18)].

### code-16

`code` shall wait for the result of the `review` call [[code-3](#code-3)] and apply the success checks [[code-18](#code-18)].

### code-17

While the coding intent follows an IR [[code-13](#code-13)], `code` shall additionally input the IR number to `review` [[code-3](#code-3)].

### code-18

`code` shall accept the correlated `review` result [[code-3](#code-3)] only for the supplied scope and a valid receipt-proven `evaluatedRevision`, with one exact success shape and the applicable verification evidence:

- clean approval with `noUnsettledFindings:true` and `evaluatedRevision`;
- implementation approval with findings with `status:'ready-with-findings'`, `reviewKind:'implementation'`, `evaluatedRevision`, a valid `sourceReviewId` UUID and nonblank `reviewerOutput`, only for a declared implementation review;
- in `verify-design` mode, REVIEW independently checks every inherited finding at the first implementation commit and final evaluated revision, and either success requires the exact `verifiedDesign:{sourceReviewId,designRevision,firstImplementationCommit}` witness matching the retained report identity, report revision and first implementation commit [[code-30](#code-30)];
- a missing, inconsistent or unexpected witness establishes no success.

### code-19

`code` shall retain every phase's commit [[code-8](#code-8)], in order, as this run's `code`-owned commits.

### code-20

`code` shall use the repository-effect receipt as the authoritative identity of each phase's new commit [[code-8](#code-8)].

### code-30

While a design report is retained [[code-29](#code-29)], `code` shall carry the report and pin its first implementation commit as follows:

- While settlement remains due, include the complete report text without its metadata in the inherited-design line of the Coder prompt [[code-1](#code-1)] [[code-2](#code-2)].
- The new IR records all obligations and assigns them to its first implementation task. The `irCommit` phase establishes no first implementation pin.
- When the first actual implementation phase accepts `directCommit`, `moreTasks` or `finalTask`, retain the receipt-owned `latestCommit` as `firstImplementationCommit` [[code-20](#code-20)] and omit the line on later tasks.
- Keep the original report and first implementation commit through later tasks and resumption for the single final REVIEW [[code-3](#code-3)].

### code-21

`code` shall require affirmative support in Coder's result for each semantic outcome of a phase [[code-1](#code-1)] [[code-2](#code-2)]:

- what follows a phase depends on no fixed presentation format of Coder's reply;
- a commit statement alone does not establish semantic completion;
- a direct or final-task result with a missing check, unresolved failure or pass dependent on uncommitted content does not establish completion;
- a result with missing accounting for any obligation due in the phase does not establish completion [[code-30](#code-30)];
- contradictory or insufficient evidence supports no forced commit outcome.

### code-28

When a phase outcome [[code-1](#code-1)] [[code-2](#code-2)] carries an IR or task reference, `code` shall retain each nonblank string supplied by the Judge verbatim, each nonnegative JSON safe integer for `irNumber` as decimal padded on the left to at least three digits, and each positive JSON safe integer for `irTask` as unpadded decimal.

## Verification

### code-22

While Coder has completed a new change intent in one direct phase, when `review` returns clean approval [[code-18](#code-18)], a `code` run shall:

- prompt Coder once with the request [[code-1](#code-1)] [[code-4](#code-4)];
- relay the executed checks and results in Coder's final report (or the reason none applies), including any required checks and original IR reference supplied in the request [[code-1](#code-1)] [[code-3](#code-3)];
- identify the phase's one new commit from the repository-effect receipt [[code-8](#code-8)] [[code-20](#code-20)];
- call `review` once, including that commit in the requested scope [[code-3](#code-3)] [[code-15](#code-15)] and no IR number [[code-17](#code-17)];
- return, only once `review` has passed [[code-16](#code-16)], that commit, the evaluated revision `review` returned, and the fact that the review passed with no unsettled findings [[code-5](#code-5)] [[code-18](#code-18)].

### code-23

While Coder creates a required one-task IR or decomposes a larger change into an IR, when `review` passes [[code-18](#code-18)], a `code` run shall:

- prompt Coder once for the new-IR phase [[code-1](#code-1)] and then once for each IR task in turn [[code-2](#code-2)] [[code-13](#code-13)], with no review between the phases [[code-14](#code-14)];
- call `review` once, after the final task, over every phase commit oldest first [[code-15](#code-15)] [[code-19](#code-19)], with the IR number [[code-17](#code-17)] and final verification report [[code-3](#code-3)];
- return the final task's commit as the last `code`-owned commit, whatever review-fix commits `review` added [[code-5](#code-5)] [[code-10](#code-10)], with no existing commit rewritten [[code-9](#code-9)].

### code-24

While the request identifies an existing IR with one or two unfinished tasks, when `review` passes [[code-18](#code-18)], a `code` run shall:

- retain numeric IR `48` as `"048"` and task ordinal `2` as `"2"`, and preserve a supplied nonblank IR identifier or task name verbatim [[code-28](#code-28)];
- prompt Coder once for each remaining task, starting with the IR's next unfinished task [[code-1](#code-1)] [[code-2](#code-2)] [[code-13](#code-13)];
- call `review` once, after the final task, over every phase commit and with the IR number [[code-3](#code-3)] [[code-15](#code-15)] [[code-17](#code-17)] [[code-19](#code-19)].

### code-25

While Coder has asked Boss a question in a phase, when Boss answers, a `code` run shall prompt Coder again in that same phase [[code-12](#code-12)], by case:

- on a first-phase question about which existing IR the request continues, which Coder asked before changing files [[code-11](#code-11)], with the first-phase instruction [[code-1](#code-1)];
- on a question in a later IR-task phase, with the IR-task instruction [[code-2](#code-2)];
- on a scope choice about Boss's existing changes, with the named paths, alternatives and answer in that phase [[code-1](#code-1)] [[code-2](#code-2)].

### code-26

When the `review` call [[code-3](#code-3)] does not pass, a `code` run shall end by case:

- on an authored abort or failure, start no further phase and report the failure and the last `code`-owned commit [[code-6](#code-6)];
- on a terminal result that fails the applicable success checks, report in the same way [[code-6](#code-6)] [[code-18](#code-18)];
- on a failure outside the authored result contract, park as failed with the control-plane error retained and no review outcome reported [[code-7](#code-7)].

### code-27

When Coder replies at the end of a phase, a `code` run shall settle the phase outcome by case [[code-21](#code-21)]:

- on affirmative support for one semantic outcome, in whatever presentation format, take that outcome;
- on a commit statement alone, or on contradictory or insufficient evidence, including incomplete verification on the committed inputs, take no commit outcome.

### code-31

When a nested CODE run receives a design report [[code-29](#code-29)], a `code` run shall establish these facts:

- A new IR assigns every obligation to its first implementation task. Direct implementation and continuation of an existing IR settle the report in their first implementation commit [[code-30](#code-30)].
- After any later tasks or resumption, REVIEW receives the original report and the receipt-owned first implementation commit [[code-3](#code-3)] [[code-30](#code-30)] [[code-32](#code-32)].
- Both successful results return the matching verification witness, the last CODE-owned commit and the revision REVIEW evaluated. A conditional result also preserves the independent implementation report [[code-5](#code-5)] [[code-18](#code-18)].
- A missing correction, reversal or mismatched witness prevents completion [[code-6](#code-6)] [[code-18](#code-18)].
