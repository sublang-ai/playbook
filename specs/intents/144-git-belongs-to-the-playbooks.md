<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-144: Git belongs to the playbooks that need it

## Status

Planned (2026-12-24).
The work is done on one branch, `feat/git-free-runtime`, in the commits below, and lands on `main` as one switch: no version runs both contracts.
Tasks 6 to 18 are one integration stage in separate commits: between them the build and the suites of what is not yet moved may fail, each commit names the focused checks it passes, and Task 18 restores the clean build and every check.
Publication of the major release, and adoption by SLC and Spex IDE, follow under their own records.

## Intent

Carry out [DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md): remove every notion of a repository from the language, the compiler definitions, the engine and the shared host, and have the reference playbooks do their Git work in their own script steps.

## Deliverables

- [ ] The decision records and package items state [DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md) and nothing it replaced.
- [ ] A script step's output can be kept as a value, and the Git steps the playbooks need are proved on real repositories and from an installed package.
- [ ] The runtime runs, saves and recovers with no notion of a repository and no `git` program.
- [ ] The seven reference playbooks and the Captain keep their guarantees by their own steps.
- [ ] Earlier sessions keep their history, and the release is prepared.

## Tasks

Records

1. [ ] **Accept the decision.** Set [DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md) to Accepted. Rewrite or remove, under [[meta-35](../meta.md#meta-35)], each decision record it replaces in whole or in part, with its `map.md` row and every citation of it. Package items change in the task that changes their behavior.

Proof of the means

2. [ ] **Keep a script step's output.** In `slc/text2gears.md`, `slc/gears2fsm.md` and `slc/link.md`: a Source step that states an exact command for Captain to run is a script item in every compile, with two results by exit status and an optional kept output declared as a player's output field is; a stated command that cannot be one refuses the compile. Bring `slc/optimize.md` and its items in line, and prove that stated commands and kept outputs compile alike with the optimize pass on and off. In the engine: for a script state that keeps its output, capture standard output whole and apart from standard error, which alone goes to the diagnostic record; reject the step when the output cannot be read whole, exceeds 16 KiB or is not UTF-8 text; return it unchanged beside the guard and exit status; save it with the step's result. State the bound, the decoding and the diagnostic record in `playbook-runtime` items. Tests run real commands.
3. [ ] **Prove the Git steps.** Write the commands that observe a repository, compare two observations for a step that must change nothing, judge a step that must commit, and set up a missing or empty repository. Prove on real repositories every rule of the table in [DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md), among them: of two files changed before the step, one committed and one left alone passes; one changed further and committed passes; one discarded fails. Prove that a judgment repeated after a restart reads the saved observation, that an observation of a large dirty worktree stays within the bound or fails closed, and that the commands run from an installed reference package outside this checkout, settling how commands several playbooks share fit each package's exact contents [[reference-packages-2](../packages/reference-packages.md#reference-packages-2)].

The runtime

4. [ ] **Record the three facts of an exchange.** The journal saves, each before the next act, that an exchange started, the reply it returned, and the result accepted from it. A saved reply not yet judged stays with its invocation's checkpoint until judged or replaced, past settlement of its turn; where the invocation has no checkpoint, as a member of a parallel group has none, the reply is kept for the report alone and the exit stays report-only [[recovery-1](../packages/recovery.md#recovery-1)]. A report of what a worker said rests on the saved reply. Nothing here reads the effect ledger. Tests include a reply saved, a failed judgment, settlement, a restart and a successful judgment with one player call in all.
5. [ ] **Decide from that record what may go on without Boss.** Apply the table in [DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md) to player steps, script steps and the steps the Captain performs itself with tools, in the engine and the shell, keeping the correction of a judgment that calls no tool. Remove the fresh conversation started by itself after a refused resumption. Tests end the process at every boundary, with missing and refused conversation hints, automatic recovery and an interrupted script, and count the calls actually made.
6. [ ] **Compile without repository outcomes.** Artifact schema 4 in `slc/text2gears.md`, `slc/gears2fsm.md`, `slc/link.md`, `materialize-link.mjs`, `workflow-contracts.json` and the registry: no repository outcome, no field filled from a receipt, no repository entry, and no delivery annotation written for PR or DEV in the definitions, which their own Sources carry from Tasks 17 and 18. Schema 3 is refused. The compiler's output is verified against the engine as soon as Tasks 7 and 8 are in.
7. [ ] **Build a development compiler.** On a branch of `sublang-ai/slc`, a build that emits and verifies schema 4 and a script result with a kept output against these definitions and this engine, shown compiling a small Source. The regeneration and the compilation evidence of the tasks below use it [[captain-playbook-6](../packages/captain-playbook.md#captain-playbook-6)]. Its release and adoption stay with SLC.
8. [ ] **Run without a repository: the engine.** Remove observation, receipts, outcome dispositions, claims, cohorts' repository operation, unresolved effects and the repository failure causes from `src/`, with their items and tests. Parallel steps run without them.
9. [ ] **Run without a repository: the host, the store and the shell.** Remove the repository capabilities, the effect ledger, the worktree facade, the reports and controls built on them, and the need for `git` at launch, with their items and tests. Keep attributed worker reports and authored delivery milestones. The host gives every step the session's working directory; tests run nested and reopened runs with the process in another directory.
10. [ ] **Move the Captain** to schema 4 with the host contract it consumes: no repository evidence in its controller contract, prompts, reports or recovery.
11. [ ] **Prove the runtime.** A playbook that writes an uncommitted report, asks a question, survives the process ending, goes on with the answer and returns the report, and a launch that only chats, each with no `git` program on the path.

The playbooks

Each move covers the Source, GEARS, FSM, linked module, registry, built files, package contents, the playbook's items in `playbook.md` and its suites.
In each, the observation a step started from survives answers and retries, a fresh entry establishes what the playbook requires, and a result is published only after its check passed.

12. [ ] **Move BRANCH.** Its own observation replaces the repository entry and the receipt-owned base revision. It keeps the working directory the host selected.
13. [ ] **Move INSPECT.** A plain folder is inspected without a repository being made.
14. [ ] **Move REVIEW.** Assessments and rebuttals that change nothing are told from fixes that commit, and every verdict returns the observed revision.
15. [ ] **Move CODE.** Each phase's observed commits reach the review of the whole, and no jump into a state passes its checks by.
16. [ ] **Move DECIDE.** The parallel proposals keep their independence, questions and cancellation; the check that they changed nothing surrounds the group; a repository is set up only at synthesis.
17. [ ] **Move PR.** It declares its own delivery milestones, and the opening ones are published only after the observed revision is checked.
18. [ ] **Move DEV.** Its nested routing, its own milestones and the delivery evidence it relays are kept. The clean build and every check pass again, and the launch that only chats runs with no `git` program under the starter configuration with all seven playbooks.

Completion

19. [ ] **Keep earlier sessions readable.** A session saved under the earlier contract, settled, uncertain or with retained runs, shows its history and refuses to be continued, restored or adopted. Tests use sessions written by the released version.
20. [ ] **Remove what is left** of the earlier contract from the public surfaces, the docs and the packaged reference playbooks, and run each reference playbook from an installed package.
21. [ ] **Prepare the release.** Changelog, upgrade notes and the major version, before the pull request. The release gates that need the change on `main` [[release-10](../packages/release.md#release-10)], and publication, come after it.

## Verification

- After every task outside the integration stage, and after its last: `pnpm build` leaves the committed files unchanged, `npx --no-install spex lint` reports no error, `node scripts/check-links.mjs` and `bash scripts/check-spdx.sh` pass, and the suites the task touches pass, named in its commit.
- Before the pull request: `pnpm test:merge` and the full checks pass.
- Each task is checked independently before the next builds on it, and the whole is reviewed independently before it merges.
