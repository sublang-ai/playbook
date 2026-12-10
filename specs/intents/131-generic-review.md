<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-131: Implement caller-independent review

## Status

Tasks 1 and 2 are complete on `fix/review-bound-does-not-fail-dev`. Task 3 is next.
The design commit is `b117de8b`, evaluated with its review fixes at `4f9adc0c`.

## Intent

Implement [DR-118](../decisions/118-review-at-the-round-bound.md) so the same REVIEW can serve any caller.
The ordinary request supplies the scope, criteria, required checks and intended use.
The round bound ends the assessment, and the caller decides how to act on its result.
Work stays on the current branch for Boss to publish by hand, with no branch, PR, release, tag or version bump.

## Deliverables

- [ ] One receipt-backed REVIEW result, with matching workflow Sources, catalog, compiled artifacts and callers.
- [ ] Removal of the caller-specific protocol, its compiler and runtime machinery, and the PR and host reporting paths identified in DR-118.
- [ ] Shorter edited Sources, one simplicity instruction in DECIDE, and a recorded disposition for every Source in the audit.
- [ ] Composed incident regressions, live acceptance results, per-workflow compiler evidence and measured word counts.

## Tasks

Make one local commit per numbered task, including its affected tests and any necessary corrections to the owning specs.
Use the evaluated design as the spec baseline and keep unrelated branch fixes intact.
For every check needing temporary installs, use one scratch directory for its installs and caches and remove it after recording the results.
Keep each changed maintained Source with its GEARS, FSM, linked module, registry and emitted siblings.
After the final task, run one independent implementation review over the evaluated design, the IR, all task commits and the resulting tree.
Keep the IDE's `.gitattributes`, `spex.yaml`, `spex.lock` and `spex-packages/` outside the commits.

1. [x] **Remove conditional delivery and PR follow-up recording.** Have DEV require a clean implementation for both routes, request review of the full authorized delivery, and pass that reviewed scope with the clean result to PR. In PR remove the report relay, pending-report swap, body recorder and recording-failure terminal. Require the same clean, verified candidate for every sender and ask for the full delivery scope on repair. Update the affected delivery predicates, public PR output, milestone evidence and controlled GitHub tests together. Preserve publication, wait, repair, merge and local-update safeguards. DR-118 records the larger PR simplification for a separate change.
2. [x] **Remove the host's review-report channel.** Remove report-specific events, Boss reply projection, save/retry handling and persistence from Captain, the CLI and session recovery, including their package entries and smoke probes. Preserve ordinary worker evidence, receipts, bounded history, saved-machine compatibility and delivered-close behavior. Exercise the real shell and session store across interruption and restore.
3. [ ] **Put instructions with the workflow that owns them.** Have DECIDE and CODE send their criteria and checks in the ordinary request text, and DEV state how it will use the design and assign any settled correction. Put the simplicity instruction once in DECIDE's shared proposal prompt. Consolidate repeated CODE and DEV instructions. Simplify BRANCH's destination input and the draft DOC's repeated commit and review instructions. Audit CAPTAIN, INSPECT and the DOC format guide too. Record any remaining case-specific duplication with its proposed simpler form.
4. [ ] **Switch REVIEW and its callers together.** Replace framed entry and mode-specific prompts with one ordinary request and the exact `{verdict,evaluatedRevision,reviewerOutput}` result. Implement the rounds, final states, four CODE and DECIDE result statuses, and retention declarations in the workflow contract [[playbook-41](../packages/playbook.md#playbook-41)]. Update the public catalog and dependent guards in the same commit. Remove the typed relay and design witness from DEV and the matching predicates in PR. Carry the design report to the first task in ordinary text and rely on CODE's single review of the entire scope. Update registry and catalog descriptions with the new interface. Exercise real direct and nested calls, including restored waits, malformed results and control-plane failures.
5. [ ] **Remove the unused compiler and runtime protocol.** Remove the handoff codec and exports, private nested-entry event, physical-boundary field mapping, and script confirmation and checkpoint fields. Reconcile the four SLC definitions, materializer modes, definition closure inputs, package files, declarations and release smoke probes with DR-118. Preserve generic call correlation, effect reconciliation, script exit handling and unrelated fixes. Test what the installed package exports and what the compiler and linker accept.
6. [ ] **Prove both incidents end to end.** Implement the composed regression cases below and rewrite the installed live fixtures for the new contract. Execute Verification on the final inputs and record actual results in this IR and the task commit.

## Verification

- Run `pnpm test` with lockfile-resolved dependencies. Exercise the REVIEW matrix [[playbook-35](../packages/playbook.md#playbook-35)] on real Git histories, including earlier fixes and rebuttals, a clean result at any round, findings with no stated use, and missing, failed, stale or uncommitted-input check evidence as the sole blocker. At the bound assert the final assessment after the third Reviewer round and second disposition, with no further round or approval wait. Verify the complete report and unchanged-receipt OID for all verdicts.
- Use the linked caller cases [[playbook-42](../packages/playbook.md#playbook-42)] to deliver the same blocked assessment to an unrelated diagnostic caller and a clean-only caller, immediately and after restore. Verify their different continuations, every CODE and DECIDE status against the catalog, and the separate paths for abort, invalid output and execution errors. Check all three unfinished-final declarations, direct REVIEW history and resumption, and investigation of the caller that stopped.
- Run the DEV incident cases [[playbook-40](../packages/playbook.md#playbook-40)] for the stale citation (12, 3, 1 findings) and untestable clause (4, 1, 1), each on local and controlled PR routes. Verify DEV continues in the same run and inspect the first implementation commit and final reviewed revision for the correction. Check that the single final review covers the complete authorized change. A material design blocker stops before CODE. Conditional implementation stops both delivery routes. PR refuses a clean result for narrower work at the right OID and requires a clean, verified repaired head before pushing.
- Run `pnpm build`, stage the intended shipping outputs, rebuild, and run `git diff --exit-code -- ':(glob)**/*.js' ':(glob)**/*.d.ts'`. Inspect `git ls-files --others --exclude-standard` for missed emitted siblings. Run `node scripts/check-slc-definition-closure.mjs <built-slc-root> slc` against the compiler used for closure verification. Run `pnpm smoke:release` for the installed package, `pnpm check:links`, `bash scripts/check-spdx.sh`, `npm run prepush` and `git diff --cached --check`.
- Run the built candidate's `pnpm exec vitest run --config vitest.acceptance.config.ts acceptance/playbook-live.acceptance.test.ts -t 'review at the round bound'`. Record the real Reviewer and Judge results for both deferrable cases and the blocking control, including the blocker returned as a completed assessment.
- For each changed maintained workflow, select an installed SLC that supports the playbook pipeline, record `slc --version`, and compile its Source in scratch with `slc playbook <source> --rebuild` against the candidate definitions, catalog and runtime. Set `SLC_PIPELINE_PATH` to a scratch root with the candidate definitions in its `playbook/` child and verify the inputs selected. Use the normal optimization passes and the configured services. Check Source agreement with `node scripts/check-slc-source-gears.mjs <source> <gears>`.
- The planning checkout has SLC 0.1.0 on PATH and a published 0.24.0 executable at `/private/tmp/slc024/node_modules/.bin/slc`. Verify availability at execution. On the final artifacts run `slc check fsm <gears> <fsm>` with the published 0.24.0 checker. Record the command, input identities, exit status, stdout and stderr per workflow. Where compilation cannot finish, identify the failed stage and hand-reconciled files and exercise the affected transitions on the linked runtime. Compare any continuation-probe finding with the linked runtime and the existing `.spex-rsi/slc-review-continuation-probe.md` note in the parent directory. Diagnose mapping and coverage findings separately. Fix real defects and retain checker strength.
- Run the sender-independence cases [[playbook-67](../packages/playbook.md#playbook-67)], inspect the authored Sources, rendered prompts, registry intents and catalog descriptions, and verify that REVIEW names no other playbook. For each edited Source set `p` to its repository-relative path, compare `git show "203b953e:$p" | wc -w` with `wc -w < "$p"`, and report both counts. Each edited Source must shrink. Baselines are REVIEW 1,908, CODE 1,983, DECIDE 617, DEV 1,471, PR 7,978, BRANCH 480, INSPECT 506, CAPTAIN 3,592 and draft DOC 204. Its format guide has 100 words. Draft DOC has no compiled artifact.

## Task 1 verification

DEV supplies the full authorized scope to CODE. For PR delivery this includes authorized commits already present when BRANCH starts, from the merge base with the target through the candidate. PR receives the same scope and the clean CODE evidence. After a repair it requires the full range through the new candidate. A conditional CODE result stops local and PR delivery before either can claim the implementation milestone.

Measured against `203b953e` with `wc -w`. The last three columns identify the checked Git blobs.

| Workflow | Before | After | Source | GEARS | FSM TypeScript |
| --- | ---: | ---: | --- | --- | --- |
| CODE | 1,983 | 1,980 | `bdea50ff15aa` | `87a0a4804bc9` | `2f3c9487e97f` |
| DEV | 1,471 | 1,293 | `f7e9df313b2e` | `67602c953187` | `f93ea7390918` |
| PR | 7,978 | 7,006 | `5e33344f8fe1` | `ded890023476` | `4bf7ec46fc89` |

The PATH executable reported `slc 0.1.0`. The build used the published `slc 0.24.0` in one scratch directory, with its Playbook runtime dependency resolved to this checkout. `SLC_PIPELINE_PATH` selected a copy of the candidate `slc/` definitions, including catalog `ea61aff2e64e`. Each final Source was submitted with `slc playbook <source> --rebuild --link <checkout>/src/runtime.ts` (runtime blob `bc839595a9c1`) and normal optimization enabled.

All three full compiles exited 1 during `text2gears`. CODE reached the third checking round with one generated prompt out of Source order, two unproved return conditions (“an” and “without”), and a reported missing producer field “a”. DEV reached the third checking round with an unproved return condition “to” on Source line 45. For PR the provider rejected a 2,032,899-character input against its 1,048,576-character limit. The maintained CODE, DEV and PR GEARS and FSMs were reconciled by hand, together with the affected PR linked module and registry. TypeScript emitted the shipping JavaScript and declarations.

For each workflow, `node scripts/check-slc-source-gears.mjs <source> <gears>` passed. The published checker ran as `slc check fsm <gears> <fsm.ts>` with its default bounds. Its outputs on the blobs above follow.

**CODE** exited 1. Stderr was empty.

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["state reviewIntent: nested playbook onDone arm 0: exhausted 64-attempt path budget","state reviewIntent: nested playbook onDone arm 1: exhausted 64-attempt path budget","code-3: FSM playbook text could not prove the complete expanded GEARS child-input composition; check literal text, relay substitution/quoting/omission, canonical compact JSON for structured relays, and comma-joined string lists"]}
```

**DEV** exited 1. Stdout was empty.

```text
slc: checker-failed: isolated verification exceeded 330000ms
```

**PR** exited 1. Stderr was empty.

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"artifact","findings":["pr-2: FSM script command is not the GEARS blockquote verbatim","pr-3: FSM playbook text has unsupported composition for <repair-history>","pr-4: FSM script command is not the GEARS blockquote verbatim","pr-5: FSM script command is not the GEARS blockquote verbatim","pr-6: FSM script command is not the GEARS blockquote verbatim","pr-7: FSM script command is not the GEARS blockquote verbatim"]}
```

CODE reached the same two unproved child result arms and child-input composition finding on the parent. Its linked tests exercise the accepted and insufficient results and compare the decoded request with its full rendered scope. PR’s five command mappers substitute the delivery pins and shell-quote them before execution. The checker compares their expanded commands with the raw GEARS placeholders. For the child request it supplies a scalar sentinel for the structured repair history, which JSON serialization quotes. The controlled repair runs exercise a populated history, and the linked script tests exercise the real substituted commands. DEV passed the schema, continuation and mapping probes. Its isolated coverage and child-input verification exceeded the worker deadline. On the parent it also failed to complete, reporting that its cooperative coverage deadline had expired. None of these runs reported the REVIEW continuation exception documented in the upstream probe.

### Linked workflows and repository checks

The following Vitest groups ran with the lockfile dependencies. Use `pnpm exec vitest run --maxWorkers 1` with the paths below. For the compiler contracts and results, set `PLAYBOOK_EXPERIMENT_COMPILER` to the built SLC checkout so the supplied-compiler cases run too.

| Files | Result |
| --- | --- |
| `reference/sdlc/dev.playbook` and `reference/sdlc/pr.playbook` | 113 DEV and 241 PR cases passed across runs. The three PR cases that timed out in the full run passed separately with their original deadlines. |
| `reference/sdlc/code.playbook/{code.playbook,code.fsm.coverage,code.fsm.introspect,code.gears-fsm}.test.ts` | 120 linked CODE and 28 artifact cases passed, including the full review request after direct work and an IR. |
| `reference/sdlc/code.playbook/captain-review-reports.integration.test.ts` and `src/delivery-milestone.integration.test.ts` | All 18 remaining host-report cases and 25 milestone cases passed. One host case needed a final isolated run at its usual deadline. |
| `src/{compiler-prompt-prefix,slc-source-contract,link-materialization,compiler-workflow-contracts,compiler-results}.test.ts` | 160 passed. The linker rerun cleared conflicting terminal color environment variables. The supplied-compiler run included all 37 result and catalog cases. |

The repository-entry integration suite ran with `-t 'through a failed check|delivery after a later'`. All nine selected cases passed across runs. The controlled GitHub case included an authorized change on the branch before DEV started and kept it in scope through the failed check, clean repair, merge and local update. It passed an isolated rerun with its original deadline. Conditional implementation on both routes withheld the CODE milestone. In `reference/sdlc/code.playbook/code-intent-review.integration.test.ts`, the three existing design-blocker controls passed. The nine cases selected by `-t 'requested status-only update|verifies a one-task change|reviews every phase commit|restores a later task|settles the inherited design on .*new-ir|carries the .* design through .*clean|carries the .* design through .*follow-up'` passed on the final scope expectations.

`pnpm build` passed. A second build after staging the emitted files passed with an empty `git diff --exit-code -- ':(glob)**/*.js' ':(glob)**/*.d.ts'` and no untracked emitted files. `node scripts/check-slc-definition-closure.mjs ../slc slc` passed with the built 0.24.0 checkout at `7210122`. `pnpm check:links` resolved all 6,161 relative links, `pnpm exec vitest run src/cross-references.test.ts` passed 27 cases, and `bash scripts/check-spdx.sh` passed for 666 files. `npm run prepush` passed, including TypeScript and Spex lint with 0 errors and 329 warnings. `git diff --cached --check` passed.

## Task 2 verification

Captain, the CLI and the session store use ordinary child results, repository receipts and worker evidence through interruption, recovery and close. The retired event ledger, its Boss-reply formatter and its acknowledgement path are gone. The installed package omits the associated declarations and JavaScript. The workflow Sources are unchanged. A rebuild reordered an inferred state union in REVIEW’s declaration.

The recovery regression interrupts a nested INSPECT after its player result reaches the real session store. With a saved worker reference, recovery quotes one bounded, attributed excerpt. An older step without a reference supplies no quote. Both cases reopen the session, deliver the complete saved child result once and retain the unchanged repository receipt. Neither reruns the worker or Judge. The composed CODE test likewise checks the complete REVIEW result before and after reopening a pending Boss question.

The following groups ran with `pnpm exec vitest run --maxWorkers 1`. The shell suites use `reference/sdlc/code.playbook/`.

| Suite or procedure | Result |
| --- | --- |
| `{captain-reply-relay.integration,ledger-reports.integration,durable-progress.integration,host-close-delivered.integration,session-store,headless-run,launch-config}.test.ts` | All 444 passed. |
| `{captain-worker-evidence-recovery.integration,worker-evidence-adoption.integration,session-store.facade}.test.ts` | All 13 passed, including both new interruption cases. |
| `code-intent-review.integration.test.ts` | All 22 passed in the package smoke. The fresh and reopened cases also passed together under `-t 'delivers the complete conditional review'` at the original scenario deadlines. |
| `reference/sdlc/captain.playbook/captain.playbook.integration.test.ts -t 'IR-046 retained resumption\|released Captain snapshot compatibility'` | All 12 selected cases passed. |

`node --check` passed for `bin/run.js` and `bin/session-store.js`. Both and `session-store.d.ts` match the generic versions on `origin/main`. Two `pnpm build` runs passed. The second reproduced the staged JavaScript and declarations with an empty `git diff --exit-code -- ':(glob)**/*.js' ':(glob)**/*.d.ts'` and no untracked emitted siblings. The workflow Sources, GEARS and FSM TypeScript used by the Task 1 static checks are unchanged. In the shipped linker text, the packed-document test caught a citation to the deleted host-confirmation spec item. Removing that citation leaves the runtime confirmation instructions for Task 5 intact. `node scripts/check-slc-definition-closure.mjs ../slc slc` passed.

`pnpm smoke:release` passed all 11 steps in an isolated install. The smoke compared 195 artifacts byte for byte, checked seven Source/GEARS pairs and passed 2,985 workflow tests, including all 30 required conformance suites. The packed session store and host-capability consumers passed strict declaration checks. Inspection of the actual tarball confirmed the retired report modules were absent and the session-store and ordinary evidence modules were present.

`pnpm exec vitest run --maxWorkers 1 src/package-surface.test.ts` passed all 95 cases after the citation correction. The compact-link-definition suite passed its shipping test and skipped the optional historical experiment, which requires two external baseline inputs. `pnpm check:links` resolved all 6,161 relative links. The cross-reference suite passed 27 cases and `bash scripts/check-spdx.sh` passed for 661 files. `npm run prepush` passed, including TypeScript and Spex lint with 0 errors and 329 warnings. `git diff --cached --check` passed.
