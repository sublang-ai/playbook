<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# code: Code

## Intent

`code` has Coder carry out a coding request in phases of one commit each, either directly or task by task through an IR. Coder verifies the completed implementation and hands the results and all phase commits to one `review`.
It ends when that review passes or fails.

Roles:

- Coder

## External Behavior

### code-4

When a caller starts `code`, the caller shall supply a coding request together with any relevant context.

### code-5

When the `review` call [[code-3](#code-3)] passes [[code-18](#code-18)], `code` shall be complete and return to its caller:

- the exact last `code`-owned commit [[code-19](#code-19)];
- the exact final evaluated repository revision;
- the fact that the intent's review passed with no unsettled findings.

### code-6

When `review` [[code-3](#code-3)] returns an authored abort or failure, or a terminal result that does not establish that the supplied scope was evaluated with no unsettled findings [[code-18](#code-18)], `code` shall start no further phase and report the failure and the last `code`-owned commit [[code-19](#code-19)] to its caller.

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

When the first phase begins for the caller's coding request [[code-4](#code-4)], Captain shall prompt Coder:

> First determine whether the request starts a new change intent or continues an existing IR with unfinished work.
> If the request may continue an existing IR but does not identify it unambiguously, ask Boss before changing files.
>
> Treat standalone documentation or status maintenance that does not implement an identified unfinished IR task as a new change intent, even when it refers to an IR with no unfinished task.
> Do not invent or reopen an IR task, claim unperformed work complete, or infer an owner decision not supplied by the caller.
>
> For a new change intent, assess whether it can be completed well in one commit.
> When the caller requires an IR for this change, as DEV does, create one even for a single task. Without that requirement, implement a one-commit change directly and create an IR for a larger change.
> When creating an IR, add it under @specs/intents, size each task to one commit, and leave implementation to the task phases. Name the required checks in Verification as runnable commands or reproducible procedures.
> For a direct change, update the affected specs and keep @specs/map.md accurate.
> Plan affected spec updates before, with, or after their corresponding code changes, either as standalone IR tasks or as explicit work within related tasks.
>
> For an existing IR with unfinished work, read the identified IR and implement exactly its next unfinished task, including corresponding tests or specs if any.
> Do not implement a later task in this phase.
> Mark the IR's progress and deliverables when relevant.
> After implementing an IR task, identify it and state whether any IR task still has unfinished Coder work; if so identify the next unfinished task, otherwise state this was the final IR task's Coder work.
> Report pending independent REVIEW, owner acceptance and later delivery/workshop steps separately; they imply an unfinished IR task only when the IR assigns that work to a remaining task.
> Report only what the IR and completed work establish, in ordinary prose without a required marker.
> If the IR will be finished after this phase, double-check that all acceptance criteria are met.
>
> Consult @specs/map.md for relevant context and @specs/meta.md for spec requirements, if needed.
>
> Keep to the original intent and follow what it asks.
> Preserve unrelated staged, unstaged and untracked changes. Build on Boss's changes where the task requires them and name the paths your commit carries. If scope is genuinely unclear, ask one question naming the affected paths and the alternatives before acting on them.
>
> For a direct change, run the applicable checks or explain why none applies. For the final IR task, execute every test named in Verification, including prose procedures and assertions. Leave owner decisions and later delivery milestones pending until they occur.
> In the direct or final phase of a CI repair, also execute the original change's relayed checks and retain its IR reference in the verification record. A completed original IR stays closed. A repair that fits one direct phase needs no repair IR.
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
> > Run results: <run-results>

Results:
- `directCommit`: Coder completed a one-commit change with no requirement to use an IR for this change, including standalone documentation or status maintenance that does not implement an identified unfinished IR task (even when it refers to an IR with no unfinished task). Every required check has a recorded passing result on inputs matching the commit, or Coder explains why none applies. The commit message and report record the commands or procedures and results, including the inherited checks and original IR reference when supplied for a CI repair. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>` and `latestCommit: <commit identity>`.
- `irCommit`: Coder made one new commit creating an IR with one or more tasks and runnable commands or reproducible procedures in Verification. No task was implemented. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, and `irNumber: <created IR identifier as a nonblank string or a nonnegative JSON safe integer>`.
- `moreTasks`: Coder continued an existing IR, implemented exactly its next unfinished task, made its one new commit, and at least one IR task remains unfinished; Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.
- `finalTask`: Coder continued an existing IR and completed its final unfinished task in one new commit. Every required check has a recorded passing result on inputs matching the commit, covering all tests in Verification and any inherited CI-repair checks. The commit message and report identify the IR, commands or procedures, and results, retaining any original IR reference supplied for a repair. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.

### code-2

When the first phase completes as a new-IR phase or a nonfinal IR-task phase [[code-1](#code-1)], or a later IR-task phase completes as nonfinal, Captain shall prompt Coder:

> Read the identified IR and implement exactly its next unfinished task, including corresponding tests or specs if any.
> Do not implement a later task in this phase.
> Mark the IR's progress and deliverables when relevant.
> After implementing an IR task, identify it and state whether any IR task still has unfinished Coder work; if so identify the next unfinished task, otherwise state this was the final IR task's Coder work.
> Report pending independent REVIEW, owner acceptance and later delivery/workshop steps separately; they imply an unfinished IR task only when the IR assigns that work to a remaining task.
> Report only what the IR and completed work establish, in ordinary prose without a required marker.
> If the IR will be finished after this phase, double-check that all acceptance criteria are met.
> The earlier phases of this intent await the one REVIEW that follows its final task; do not ask Boss to review or approve them.
>
> Keep to the original intent and follow what it asks.
> Preserve unrelated staged, unstaged and untracked changes. Build on Boss's changes where the task requires them and name the paths your commit carries. If scope is genuinely unclear, ask one question naming the affected paths and the alternatives before acting on them.
>
> For a direct change, run the applicable checks or explain why none applies. For the final IR task, execute every test named in Verification, including prose procedures and assertions. Leave owner decisions and later delivery milestones pending until they occur.
> In the direct or final phase of a CI repair, also execute the original change's relayed checks and retain its IR reference in the verification record. A completed original IR stays closed. A repair that fits one direct phase needs no repair IR.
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
> > Run results: <run-results>

Results:
- `moreTasks`: Coder implemented exactly the IR's next unfinished task, made its one new commit, and at least one IR task remains unfinished; Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.
- `finalTask`: Coder continued an existing IR and completed its final unfinished task in one new commit. Every required check has a recorded passing result on inputs matching the commit, covering all tests in Verification and any inherited CI-repair checks. The commit message and report identify the IR, commands or procedures, and results, retaining any original IR reference supplied for a repair. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.

### code-3

When the direct phase [[code-1](#code-1)] or the final IR-task phase [[code-1](#code-1)] [[code-2](#code-2)] ends with its one new commit [[code-8](#code-8)], Captain shall call playbook `review`:

> > Original intent: <caller-input>
> > Review scope: every commit of this coding intent, namely <code-commits>, and its resulting repository state.
> > Coder output: <coder-output>
>
> > IR number: <ir-number>

### code-13

`code` shall run the caller's request [[code-4](#code-4)] as one of these phase sequences [[code-1](#code-1)] [[code-2](#code-2)]:

- for a new change intent, including standalone documentation or status maintenance that does not implement an identified unfinished IR task, a new-IR phase followed by one phase per task when the caller requires an IR or the work needs multiple commits, and otherwise one direct implementation phase;
- for an existing IR, one IR-task phase for each remaining unfinished task, starting with its next unfinished task.

### code-14

`code` shall start no review after a new-IR or a nonfinal IR-task phase [[code-1](#code-1)] [[code-2](#code-2)].

### code-15

`code` shall call `review` [[code-3](#code-3)] once over every `code`-owned commit of this run [[code-19](#code-19)], oldest first.

### code-16

`code` shall wait until the `review` call [[code-3](#code-3)] passes with no unsettled findings [[code-18](#code-18)].

### code-17

While the coding intent follows an IR [[code-13](#code-13)], `code` shall additionally input the IR number to `review` [[code-3](#code-3)].

### code-18

`code` shall treat the `review` call [[code-3](#code-3)] as passed only on a result that:

- applies to the supplied review scope;
- returns the exact evaluated repository revision;
- affirmatively establishes that no unsettled findings remain.

### code-19

`code` shall retain every phase's commit [[code-8](#code-8)], in order, as this run's `code`-owned commits.

### code-20

`code` shall use the repository-effect receipt as the authoritative identity of each phase's new commit [[code-8](#code-8)].

### code-21

`code` shall require affirmative support in Coder's result for each semantic outcome of a phase [[code-1](#code-1)] [[code-2](#code-2)]:

- what follows a phase depends on no fixed presentation format of Coder's reply;
- a commit statement alone does not establish semantic completion;
- a direct or final-task result with a missing check, unresolved failure or pass dependent on uncommitted content does not establish completion;
- contradictory or insufficient evidence supports no forced commit outcome.

### code-28

When a phase outcome [[code-1](#code-1)] [[code-2](#code-2)] carries an IR or task reference, `code` shall retain each nonblank string supplied by the Judge verbatim, each nonnegative JSON safe integer for `irNumber` as decimal padded on the left to at least three digits, and each positive JSON safe integer for `irTask` as unpadded decimal.

## Verification

### code-22

While Coder has completed a new change intent in one direct phase, when `review` passes [[code-18](#code-18)], a `code` run shall:

- prompt Coder once with the caller's request [[code-1](#code-1)] [[code-4](#code-4)];
- relay the executed checks and results in Coder's final report (or the reason none applies), including the original verification and IR reference supplied for a CI repair [[code-1](#code-1)] [[code-3](#code-3)];
- identify the phase's one new commit from the repository-effect receipt [[code-8](#code-8)] [[code-20](#code-20)];
- call `review` once, with that commit as the review scope [[code-3](#code-3)] [[code-15](#code-15)] and no IR number [[code-17](#code-17)];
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
- on a terminal result that omits the evaluated revision or does not establish that the supplied scope was evaluated with no unsettled findings, report in the same way [[code-6](#code-6)] [[code-18](#code-18)];
- on a failure outside the authored result contract, park as failed with the control-plane error retained and no review outcome reported [[code-7](#code-7)].

### code-27

When Coder replies at the end of a phase, a `code` run shall settle the phase outcome by case [[code-21](#code-21)]:

- on affirmative support for one semantic outcome, in whatever presentation format, take that outcome;
- on a commit statement alone, or on contradictory or insufficient evidence, including incomplete verification on the committed inputs, take no commit outcome.
