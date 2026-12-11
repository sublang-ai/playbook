<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-131: Implement caller-independent review

## Status

Coder completed all six tasks on `fix/review-bound-does-not-fail-dev` and addressed all four findings from the independent implementation REVIEW at `f1013167`. Review of the fixes, Boss's acceptance and manual publication are pending.
The design commit is `b117de8b`, evaluated with its review fixes at `4f9adc0c`.

## Intent

Implement [DR-118](../decisions/118-review-at-the-round-bound.md) so the same REVIEW can serve any caller.
The ordinary request supplies the scope, criteria, required checks and intended use.
The round bound ends the assessment, and the caller decides how to act on its result.
Work stays on the current branch for Boss to publish by hand, with no branch, PR, release, tag or version bump.

## Deliverables

- [x] One receipt-backed REVIEW result, with matching workflow Sources, catalog, compiled artifacts and callers.
- [x] Removal of the caller-specific protocol, its compiler and runtime machinery, and the PR and host reporting paths identified in DR-118.
- [x] Shorter edited Sources, one simplicity instruction in DECIDE, and a recorded disposition for every Source in the audit.
- [x] Composed incident regressions, live acceptance results, per-workflow compiler evidence and measured word counts.

## Tasks

Make one local commit per numbered task, including its affected tests and any necessary corrections to the owning specs.
Use the evaluated design as the spec baseline and keep unrelated branch fixes intact.
For every check needing temporary installs, use one scratch directory for its installs and caches and remove it after recording the results.
Keep each changed maintained Source with its GEARS, FSM, linked module, registry and emitted siblings.
After the final task, run one independent implementation review over the evaluated design, the IR, all task commits and the resulting tree.
Keep the IDE's `.gitattributes`, `spex.yaml`, `spex.lock` and `spex-packages/` outside the commits.

1. [x] **Remove conditional delivery and PR follow-up recording.** Have DEV require a clean implementation for both routes, request review of the full authorized delivery, and pass that reviewed scope with the clean result to PR. In PR remove the report relay, pending-report swap, body recorder and recording-failure terminal. Require the same clean, verified candidate for every sender and ask for the full delivery scope on repair. Update the affected delivery predicates, public PR output, milestone evidence and controlled GitHub tests together. Preserve publication, wait, repair, merge and local-update safeguards. DR-118 records the larger PR simplification for a separate change.
2. [x] **Remove the host's review-report channel.** Remove report-specific events, Boss reply projection, save/retry handling and persistence from Captain, the CLI and session recovery, including their package entries and smoke probes. Preserve ordinary worker evidence, receipts, bounded history, saved-machine compatibility and delivered-close behavior. Exercise the real shell and session store across interruption and restore.
3. [x] **Put instructions with the workflow that owns them.** Have DECIDE and CODE send their criteria and checks in the ordinary request text, and DEV state how it will use the design and assign any settled correction. Put the simplicity instruction once in DECIDE's shared proposal prompt. Consolidate repeated CODE and DEV instructions. Simplify BRANCH's destination input and the draft DOC's repeated commit and review instructions. Audit CAPTAIN, INSPECT and the DOC format guide too. Record any remaining case-specific duplication with its proposed simpler form.
4. [x] **Switch REVIEW and its callers together.** Replace framed entry and mode-specific prompts with one ordinary request and the exact `{verdict,evaluatedRevision,reviewerOutput}` result. Implement the rounds, final states, four CODE and DECIDE result statuses, and retention declarations in the workflow contract [[playbook-41](../packages/playbook.md#playbook-41)]. Update the public catalog and dependent guards in the same commit. Remove the typed relay and design witness from DEV and the matching predicates in PR. Carry the design report to the first task in ordinary text and rely on CODE's single review of the entire scope. Update registry and catalog descriptions with the new interface. Exercise real direct and nested calls, including restored waits, malformed results and control-plane failures.
5. [x] **Remove the unused compiler and runtime protocol.** Remove the handoff codec and exports, private nested-entry event, physical-boundary field mapping, and script confirmation and checkpoint fields. Reconcile the four SLC definitions, materializer modes, definition closure inputs, package files, declarations and release smoke probes with DR-118. Preserve generic call correlation, effect reconciliation, script exit handling and unrelated fixes. Test what the installed package exports and what the compiler and linker accept.
6. [x] **Prove both incidents end to end.** Implement the composed regression cases below and rewrite the installed live fixtures for the new contract. Execute Verification on the final inputs and record actual results in this IR and the task commit.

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

## Task 3 verification

DECIDE's shared proposal prompt gives both proposers the DR-118 instruction once.
Its ordinary REVIEW request asks whether the decision meets the original intent, accounts for the proposal and settles the required choices.
CODE supplies implementation criteria, check sources, evidence requirements for fixes and any stated use in the ordinary request.
Its initial and later implementation prompts share the IR-task instructions.
DEV tells DECIDE which corrections can proceed to implementation, assigns those to the first implementation task and requires independent verification there and at the final revision.
The framed handoff, witness, old result contracts and REVIEW's duplicate instructions are the coordinated switch in Task 4.

### Source audit and measurements

Counts use `git show "203b953e:$p" | wc -w` and `wc -w < "$p"` for each Source.
The last three columns identify the Task 3 inputs by Git blob.

| Source | Before | After | Source blob | GEARS blob | FSM TS blob |
| --- | ---: | ---: | --- | --- | --- |
| BRANCH | 480 | 471 | `ed6074e4faf0` | `3b65717e1736` | `6e239c4d7fbb` |
| CODE | 1,983 | 1,898 | `f60b2ca3cede` | `dca42f5efb10` | `799ddee0f61d` |
| DECIDE | 617 | 450 | `79b736bec432` | `065851f3cb70` | `d98d40c210b0` |
| DEV | 1,471 | 1,258 | `64c3275fb64e` | `bf1c6846f7b6` | `13df86a3efdc` |
| DOC | 204 | 166 | `c6c495c87961` | — | — |

- BRANCH checks the repository and base supplied in ordinary request text. Draft DOC shares the commit convention and gives Reviewer one instruction for the selected scope. Its 100-word format guide describes document structure and needs no workflow change.
- CODE takes IR and check obligations from the request. DECIDE leaves the next step to the requester. DEV states result provenance once and shares planning context and delivery requirements between routes.
- REVIEW (1,908 words) still has the typed modes, caller prompts and publication assumptions. Task 4 replaces these together with the CODE and DECIDE transport, DEV witness and corresponding registry and catalog descriptions. Task 5 then removes the unused compiler/runtime protocol.
- PR remains at 7,006 words after Task 1 (originally 7,978). Its length is over-design. DR-118 defers the larger rewrite to share the duplicated wait and pinned Git/GitHub operations while preserving repair, exact-candidate merge and safe local update.
- CAPTAIN (3,592 words) selects children by catalog intent. Its prompts repeat Boss-facing reply constraints across decision, command and settlement. Those rules could share one instruction while keeping each prompt's evidence and action limits. INSPECT (506 words) takes the subject and available evidence from its request and host. Its checks on attachments and running interfaces depend on the available evidence. Neither Source assumes a calling workflow.

### Compiler and linked verification

The PATH SLC reported 0.1.0.
For each of the four maintained Sources above, the published SLC 0.24.0 ran `slc playbook <source> --rebuild --link <checkout>/src/runtime.ts` with normal optimization, the configured Codex service and an isolated output directory.
The scratch compiler resolved its runtime dependency to this checkout (`src/runtime.ts` blob `bc839595a9c1`).
`SLC_PIPELINE_PATH` selected a byte-identical copy of the candidate definitions (tree `e00c730fc253`, catalog `ea61aff2e64e`).
Each final Source matched the blob in the table.
DOC is an uncompiled draft.

All four full compiles exited 1 at the third `text2gears` checking round:

| Source | Unresolved findings on generated GEARS |
| --- | --- |
| BRANCH | Line 37, unsupported terminal return condition “the”. |
| CODE | Generated `code-14` prompt fragments out of Source order. Line 81, unsupported return condition “without”. Line 125, no producer field “a”. |
| DECIDE | Line 58, unsupported return condition “clean”. Line 64, no producer field “the”. |
| DEV | Line 45, unsupported return condition “to”. |

For BRANCH, CODE, DECIDE and DEV the maintained GEARS and FSM TypeScript were reconciled by hand.
The linked modules use the updated FSMs, and TypeScript emitted the four shipping FSM JavaScript files.
`node scripts/check-slc-source-gears.mjs <source> <gears>` passed for all four.
The published checker ran `slc check fsm <gears> <fsm.ts>` on each pair in the table with its default limits.
Stderr was empty in every case.
The following is its stdout.

**BRANCH** exited 0.

```json
{"schema":"sublang.slc.check.v1","status":"verified","findings":[]}
```

**CODE** exited 1.

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["state reviewIntent: nested playbook onDone arm 0: exhausted 64-attempt path budget","state reviewIntent: nested playbook onDone arm 1: exhausted 64-attempt path budget","code-3: FSM playbook text could not prove the complete expanded GEARS child-input composition; check literal text, relay substitution/quoting/omission, canonical compact JSON for structured relays, and comma-joined string lists"]}
```

**DECIDE** exited 1.

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["state reviewCommit: nested playbook onDone arm 0 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onDone arm 0: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onDone arm 1 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onDone arm 1: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onDone arm 2 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onDone arm 2: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onError arm 0 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onError arm 0: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onError arm 1 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onError arm 1: exhausted 8-invocation path depth; exhausted 64-attempt path budget","BOSS_INTERRUPT target synthesizeCommit: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: result \"committed\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: result \"needsBossReply\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: onDone arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: onDone arm 1 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: onError arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","decide-4: FSM playbook text has unsupported composition (input evaluation or literal identity changed)"]}
```

**DEV** exited 1.

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["state createBranch: nested playbook onDone arm 0: exhausted 64-attempt path budget","state createBranch: nested playbook onDone arm 1: exhausted 64-attempt path budget","state callCode: nested playbook onDone arm 0: exhausted 64-attempt path budget","state callCode: nested playbook onDone arm 1: exhausted 64-attempt path budget","state callDecide: nested playbook onDone arm 0: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onDone arm 0 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onDone arm 0: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onDone arm 1 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onDone arm 1: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onDone arm 2 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onDone arm 2: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onError arm 0 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onError arm 0: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onError arm 1 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onError arm 1: exhausted 64-attempt path budget","state openPullRequest: nested playbook onDone arm 0 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onDone arm 0: exhausted 64-attempt path budget","state openPullRequest: nested playbook onDone arm 1 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onDone arm 1: exhausted 64-attempt path budget","state openPullRequest: nested playbook onError arm 0 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onError arm 0: exhausted 64-attempt path budget","state openPullRequest: nested playbook onError arm 1 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onError arm 1: exhausted 64-attempt path budget","dev-2: FSM playbook text could not prove the complete expanded GEARS child-input composition; check literal text, relay substitution/quoting/omission, canonical compact JSON for structured relays, and comma-joined string lists","dev-4: FSM playbook text has unsupported composition (input evaluation or literal identity changed)","dev-6: FSM playbook text could not prove the complete expanded GEARS child-input composition; check literal text, relay substitution/quoting/omission, canonical compact JSON for structured relays, and comma-joined string lists"]}
```

CODE's three findings match Task 1.
On DECIDE and DEV the published checker produced byte-identical stdout on parent `058828d7`.
The bounded search leaves nested result arms unproved, including those beyond DECIDE's parallel proposal join.
The composition probe supplies a string in place of an optional structured handoff and cannot reconstruct DEV's derived delivery scope from a direct context-field substitution.
The linked suites exercise real child entry, compare the expanded scope and ordinary requests, and consume the results before and after suspension.
The upstream REVIEW continuation probe concerns a different state and input.

The linked and contract suites ran with `pnpm exec vitest run --maxWorkers 1`:

| Suites | Result |
| --- | --- |
| `reference/sdlc/{branch,decide,dev}.playbook` and the six `code.{fsm.coverage,fsm.introspect,gears-fsm,playbook,playbook.contract,prompt-contract}.test.ts` suites | All 450 passed. The cases cover BRANCH's supplied destination, both proposer prompts, direct and IR implementation, complete nested requests with criteria and checks, and both DEV delivery routes. |
| `src/{slc-source-contract,compiler-nested-calls,compiler-prompt-prefix}.test.ts` | All 64 passed on final inputs. Updating the scope fixture preserved its requirement to include every phase commit. Keeping DECIDE's topic as a standalone relay preserved the existing out-of-order mutation check. |
| `reference/sdlc/captain.playbook/captain.playbook.integration.test.ts -t 'publishes DECIDE'` | Both shell cases passed. |
| `reference/sdlc/code.playbook/captain-repository-entry.integration.test.ts` | All 38 passed, including the branch-through-repair path with a reviewed pre-existing commit. |
| `reference/sdlc/code.playbook/code-intent-review.integration.test.ts` | All 22 passed together with `PLAYBOOK_INTENT_REVIEW_EVIDENCE_DIR` set to task scratch. After two early stops in a previous full run, the standalone follow-up and clean adoption cases passed both in isolation and in the full rerun at their original deadlines. Their cause did not reproduce. |
| `src/cross-references.test.ts` | All 27 passed. |

Two `pnpm build` runs on final TypeScript passed.
After staging the emitted files, the second build left `git diff --exit-code -- ':(glob)**/*.js' ':(glob)**/*.d.ts'` empty, and `git ls-files --others --exclude-standard` found no missed outputs.
`node scripts/check-slc-definition-closure.mjs ../slc slc` passed.
`pnpm check:links` resolved all 6,161 relative links, and `bash scripts/check-spdx.sh` passed for 661 files.
`spex lint` reported 0 errors and 329 warnings.
`npm run prepush` and `git diff --cached --check` passed.

## Task 4 verification

REVIEW takes the ordinary request on both entry paths. At the bound its three verdicts all complete the child. The accepted Reviewer exchange supplies the report and the unchanged receipt supplies its revision. CODE and DECIDE distinguish a completed blocking assessment from failure to obtain an assessment. DEV assigns permissible corrections in ordinary quoted text. Both delivery routes and PR repair require the exact clean CODE result. PR's guard already enforced this in Task 1.

Measured with `wc -w` against `203b953e`. The last three columns identify the maintained inputs to the checks.

| Source | Before | After | Source blob | GEARS blob | FSM TypeScript blob |
| --- | ---: | ---: | --- | --- | --- |
| REVIEW | 1908 | 951 | `931ef99d41e7` | `bea973f0c63a` | `cf8132fd3ea5` |
| CODE | 1983 | 1586 | `a6314d700cf9` | `710dbcd585c9` | `30324cf222ea` |
| DECIDE | 617 | 445 | `9671560a3dfd` | `8756298bc4c9` | `f6a3cf0ff144` |
| DEV | 1471 | 1201 | `586150266307` | `117888ecc768` | `742946c91aea` |

### SLC and artifact reconciliation

The PATH compiler reported 0.1.0. Published SLC 0.24.0 compiled each Source in task scratch with `slc playbook <source> --rebuild --link <checkout>/src/runtime.ts`, normal optimization and the configured Codex service. `SLC_PIPELINE_PATH` selected a byte-identical copy of the staged definitions and catalog. The submitted Sources matched the table above. The runtime dependency resolved to this checkout.

| Workflow | Full compile result |
| --- | --- |
| REVIEW | Exit 0 through link. The generated FSM accepted a nonblank, invalid Git OID and changed the entry event and Coder disposition state ID. The maintained artifact preserves strict receipt validation and compatible saved waits. |
| CODE | Exit 1 at `text2gears` round three. The checker parsed “return without committing” on line 74 as an unsupported terminal return condition `without`. The linked Boss-question case suspends the phase and resumes it on the answer. |
| DECIDE | Exit 1 at `gears2fsm` round three. The generated machine passed the parallel join and request composition checks. Twenty bounded-search findings remained on the proposal, synthesis, interrupt and review paths. |
| DEV | Exit 1 at `text2gears` round three. The checker parsed “shall not return to the session Captain” on line 45 as an unsupported terminal return condition `to`. Both delivery paths apply the plan in DEV. |

The generated REVIEW FSM (`e257a0a714c8`) and linked module (`f055fb5beff6`) were checked in scratch.
To reproduce the comparison, provide the generated and maintained XState machines with a player actor resolving `{guard:'noFindings',reviewerOutput:'Completed the assessment.',evaluatedRevision:'short'}` and start each with its declared entry event.
The generated machine finished with `{verdict:'clean',evaluatedRevision:'short',reviewerOutput:'Completed the assessment.'}`. The maintained one parked at `failed`.
The generated machine uses `BOSS_TASK` and `coderDisposition` in place of the maintained `START_REVIEW` and `fixFindings`.

The GEARS and FSM TypeScript for REVIEW, CODE, DECIDE and DEV were hand-reconciled under their respective `reference/sdlc/<workflow>.playbook/` directories. The linked modules use these FSMs. `node scripts/check-slc-source-gears.mjs <source> <gears>` passed for all four. The REVIEW link descriptor reproduced its maintained module byte for byte. Catalog blob `7bfd14fb0276` and runtime input `bc839595a9c1` identify the shared compile inputs.

Published `slc check fsm <gears> <fsm.ts>` ran on the table's shipping artifacts with its default limits. Each exited 1 with category `unverified` and empty stderr. Their exact stdout follows.

**REVIEW**

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["BOSS_INTERRUPT target fixFindings: exhausted 8-invocation path depth; exhausted 64-attempt path budget","BOSS_INTERRUPT target reviewAfterFix: exhausted 8-invocation path depth; exhausted 64-attempt path budget","BOSS_INTERRUPT target reviewAfterRejection: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state firstReview: onDone arm 0 remains unproved: exhausted 64-attempt path budget","state firstReview: onDone arm 1 remains unproved: exhausted 64-attempt path budget","state firstReview: onDone arm 2 remains unproved: exhausted 64-attempt path budget","state fixFindings: result \"committed\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: result \"rejectedAll\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: result \"needsBossReply\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: onDone arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: onDone arm 1 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: onDone arm 2 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: onError arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: result \"hasFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: result \"readyWithFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: result \"noFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: result \"needsBossReply\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 1 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 2 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 3 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 4 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 5 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onError arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: result \"hasFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: result \"readyWithFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: result \"noFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: result \"needsBossReply\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 1 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 2 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 3 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 4 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 5 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onError arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget"]}
```

**CODE**

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["state reviewIntent: nested playbook onDone arm 0: exhausted 64-attempt path budget","state reviewIntent: nested playbook onDone arm 1: exhausted 64-attempt path budget","state reviewIntent: nested playbook onDone arm 2: exhausted 64-attempt path budget"]}
```

**DECIDE**

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["state reviewCommit: nested playbook onDone arm 0 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onDone arm 0: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onDone arm 1 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onDone arm 1: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onDone arm 2 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onDone arm 2: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onDone arm 3 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onDone arm 3: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onError arm 0 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onError arm 0: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onError arm 1 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onError arm 1: exhausted 8-invocation path depth; exhausted 64-attempt path budget","BOSS_INTERRUPT target synthesizeCommit: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: result \"committed\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: result \"needsBossReply\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: onDone arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: onDone arm 1 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: onError arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget"]}
```

**DEV**

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["state createBranch: nested playbook onDone arm 0: exhausted 64-attempt path budget","state createBranch: nested playbook onDone arm 1: exhausted 64-attempt path budget","state callCode: nested playbook onDone arm 0: exhausted 64-attempt path budget","state callCode: nested playbook onDone arm 1: exhausted 64-attempt path budget","state callDecide: nested playbook onDone arm 0: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onDone arm 0 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onDone arm 0: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onDone arm 1 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onDone arm 1: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onDone arm 2 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onDone arm 2: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onError arm 0 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onError arm 0: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onError arm 1 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onError arm 1: exhausted 64-attempt path budget","state openPullRequest: nested playbook onDone arm 0 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onDone arm 0: exhausted 64-attempt path budget","state openPullRequest: nested playbook onDone arm 1 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onDone arm 1: exhausted 64-attempt path budget","state openPullRequest: nested playbook onError arm 0 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onError arm 0: exhausted 64-attempt path budget","state openPullRequest: nested playbook onError arm 1 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onError arm 1: exhausted 64-attempt path budget","dev-2: FSM playbook text could not prove the complete expanded GEARS child-input composition; check literal text, relay substitution/quoting/omission, canonical compact JSON for structured relays, and comma-joined string lists","dev-4: FSM playbook text could not prove the complete expanded GEARS child-input composition; check literal text, relay substitution/quoting/omission, canonical compact JSON for structured relays, and comma-joined string lists","dev-6: FSM playbook text could not prove the complete expanded GEARS child-input composition; check literal text, relay substitution/quoting/omission, canonical compact JSON for structured relays, and comma-joined string lists"]}
```

REVIEW's coverage synthesizes placeholder strings for receipt fields such as `evaluatedRevision` and `latestCommit`. Strict OID guards reject those strings. The previous continuation and duplicate first-state mapping findings are gone. CODE's three verdict arms and DECIDE's nested review and synthesis paths exceeded the search limits. DEV also has three unproved child-request compositions involving optional and derived relay values. The linked suites exercise the actual fields, requests and transitions with valid receipts, including replies after restore.

### Linked and package verification

Each suite ran with `pnpm exec vitest run --maxWorkers 1` and its original deadlines.

| Suite or selection | Result |
| --- | --- |
| `reference/sdlc/review.playbook` | 82 passed. Direct and nested requests, all three receipt-backed verdicts, both disposition paths, missing check evidence, interruption and restored third-round waits. |
| `reference/sdlc/code.playbook/code.*.test.ts` | 151 passed. CODE routes all four statuses and distinguishes invalid assessments, authored failures and control-plane errors. |
| `reference/sdlc/decide.playbook` and `reference/sdlc/code.playbook/review-assessment-routing.integration.test.ts` | 139 passed. An unrelated diagnostic caller accepts the same blocked assessment a clean-only caller rejects, including across restore. DECIDE's linked results agree with its declared finals. |
| `reference/sdlc/code.playbook/code-intent-review.integration.test.ts` | All 22 composed cases passed on the final artifacts with `PLAYBOOK_INTENT_REVIEW_EVIDENCE_DIR` in task scratch. They exercised cumulative review, assigned corrections, restored waits and both delivery routes. |
| `reference/sdlc/dev.playbook` | 107 passed, including exact clean-only delivery and ordinary multiline design corrections. |
| `reference/sdlc/code.playbook/captain-repository-entry.integration.test.ts` | 38 passed, including all repository-entry variants and controlled PR repair. |
| `reference/sdlc/captain.playbook/captain.playbook.integration.test.ts` and `reference/sdlc/code.playbook/launch-config.test.ts` | 386 passed. A blocked root REVIEW clears its retained generation. After a later direct REVIEW, the shell can still investigate the CODE or DECIDE caller that stopped. |
| `reference/sdlc/pr.playbook/pr.playbook.test.ts -t 'stops a repair with\|relays a resolved'` | Five passed. The canonical conditional, blocked and failed CODE results cannot publish a repair. |
| `src/xstate-playbook-runtime.test.ts` and `reference/sdlc/code.playbook/headless-run.test.ts -t 'round-trips the real CODE runtime\|pre-existing changes carried by a real commit'` | Both selected cases passed. |
| `src/{compiler-workflow-contracts,compiler-results,compiler-nested-calls,compiler-prompt-prefix,slc-source-contract}.test.ts` | All 101 distinct cases passed. The two gated suites used `PLAYBOOK_EXPERIMENT_COMPILER="$PWD/../slc"` for the actual compiler and catalog closure. |

The sender audit checked the maintained REVIEW Source, registry, GEARS, FSM and linked module for other workflow IDs. It also checked the public catalog and maintained call chain for the retired header, kinds and witness fields. Both searches were clear. The shortened BRANCH, PR and draft DOC Sources and the other audited Sources have the Task 3 counts.

Initial concurrent runs hit existing deadlines or stopped early in repository-entry, composed intent review, restored diagnostic routing and catalog type checking. Focused reruns and the complete affected suites passed at their original limits. The catalog closure test now mutates the shared report definition. The final standalone checker kept its original probe settings.

Two `pnpm build` runs passed on the final TypeScript. After staging, the second build left `git diff --exit-code -- ':(glob)**/*.js' ':(glob)**/*.d.ts'` empty. `git ls-files --others --exclude-standard` found no missed outputs. `node scripts/check-slc-definition-closure.mjs ../slc slc` passed.
The 27 cross-reference cases passed. `pnpm check:links` resolved 6,160 relative links, and `bash scripts/check-spdx.sh` verified 662 files. `spex lint` reported 0 errors and 329 warnings. `npm run prepush` and `git diff --cached --check` passed.

## Task 5 verification

Direct and nested calls enter with the same request text. The shared runtime gets declared runtime-owned fields from explicit evidence. It still reconciles the full call receipt, and a restored script boundary delivers the saved exit result without executing the command again. The handoff codec, private entry event, accepted-boundary field mapping and script confirmation are retired across runtime, declarations, compiler definitions and materializer.

Packed with `npm pack --pack-destination <scratch> --json` and installed the tarball with `npm install --offline --prefix <consumer> --no-save --no-package-lock` after priming the scratch dependency cache. All 193 installed files matched the candidate bytes. The release-smoke construction probe loaded all eight workflows and checked the installed JavaScript exports. A strict NodeNext TypeScript consumer resolved the ordinary API and verified the removed codec, types and checkpoint field were unavailable. The temporary installation was deleted.

`node scripts/check-slc-definition-closure.mjs ../slc slc` passed. Using the same compiler's `deriveClosure`, optimize depends only on its own definition, gears2fsm keeps its definition, link, text2gears and the catalog, and link keeps its definition, the materializer, the catalog and the three preceding definitions. The materializer, optimize definition and pin-input sidecar match their versions on `origin/main`.

The following 1,097 distinct tests passed with `pnpm exec vitest run --maxWorkers 1`. Compiler-gated checks used `PLAYBOOK_EXPERIMENT_COMPILER="$PWD/../slc"`.

| Suite selection | Result |
| --- | --- |
| `src/{runtime,xstate-runtime,xstate-playbook-runtime,call-continuation.integration,nested-playbook.integration,durable-step.integration,step-recovery.integration,script-output.integration}.test.ts` | 724 passed. The three tests that write through `/dev/stdout` and `/dev/stderr` passed with device access after the sandbox denied those writes. Seven Windows code-page cases skipped on macOS. |
| `src/{link-materialization,link-materialization-labelled,compiler-results,compiler-nested-calls,compiler-workflow-contracts,optimization-predicates}.test.ts` | 87 passed. The linker executed zero and nonzero scripts and rejected both retired descriptor members and CLI modes without replacing the existing target. The emitted CODE, DEV and DECIDE passed their maintained suites. |
| `src/{package-surface,release-smoke,compact-link-definition,fsm-scaffolding,compiler-prompt-prefix}.test.ts` | 168 passed. The optional 12.3 archive reconstruction skipped without its historical package and source. The three packed-document cases passed again against the final linker text. |
| `reference/sdlc/review.playbook`, `reference/sdlc/code.playbook/review-assessment-routing.integration.test.ts`, `src/cross-references.test.ts` | 118 passed, including an ordinary header-like request, restored assessments, different caller decisions on the same result and all 27 cross-reference tests. |

The labelled-link, compiler workflow contracts and scaffolding suites exceeded their original deadlines under load. One retry passed its assertions but failed Vitest's worker update. The three complete suites passed with the stock `--pool threads --maxWorkers 1`, the same Apple Git executable selected directly, and their original time limits.

Two `pnpm build` runs passed. The second reproduced staged JavaScript and declarations (`git diff --exit-code -- ':(glob)**/*.js' ':(glob)**/*.d.ts'`), and `git ls-files --others --exclude-standard` found no missed siblings. A search of shipping sources, definitions and the catalog found no retired entry event, field mapping, handoff or confirmation API. Workflow Sources and their compiled artifacts have no Task 5 changes.

`pnpm check:links` resolved 6,160 relative links. `bash scripts/check-spdx.sh` verified 659 files. `spex lint` reported 0 errors and 329 warnings. `npm run prepush` and `git diff --cached --check` passed.

## Task 6 verification

The final checks compare the candidate with the Source baseline at `203b953e`.
The checked-in lockfile and the installed `node_modules/.pnpm/lock.yaml` parse to the same dependency graph.
`node scripts/check-slc-definition-closure.mjs ../slc slc` passed with the candidate definitions.

`pnpm test` passed on Node 22.24.0 with pnpm 11.25.0. The main invocation passed 4,365 tests with 36 skipped. The separate Cligent capability invocation passed all 156 tests. A scratch Git launcher executed the system Git with its normal template and helper paths. Earlier runs that competed for resources or selected a Git without its hook templates were superseded. All committed tests used their existing deadlines.

The sender conformance suite checks the authored Sources, rendered prompts, registry intents and workflow catalog against the outgoing calls in the maintained workflows.
The direct and unrelated nested entry cases exercise ordinary requests and the same admission and result contracts.
The focused run of `src/slc-source-contract.test.ts` and the linked DECIDE, BRANCH and PR cases passed all 11 selected tests.
The DEV and INSPECT entry checks passed all eight selected cases. The nested INSPECT case sends the same request and screenshot through an independently registered caller.

The interactive-session fixture now takes CODE's intent from its registry. Its stale copy caused 22 fresh-session cases to stop at the frozen-manifest identity check. All 48 cases passed after the correction, including rejection of a deliberately changed manifest and restoration with a matching one. The package dry run confirmed the fixture is excluded from the tarball.

On Node 25.8.0 the two-hop `module.require` freshness test failed with `ERR_MODULE_NOT_FOUND`, with and without a compile cache. On 22.19.0 three artifact-environment tests failed during the CommonJS bootstrap. The loader and its tests match `origin/main` byte for byte. The current CI Node 22 line, 22.24.0, passed all 17 artifact-environment tests. A separate native import probe loaded value 1, then value 999, through each of `require` and `module.require`. The official Darwin ARM64 Node archive matched the published SHA-256 checksum.

The PR checker exposed a difference between the authored shell command and its rendering when a delivery pin was absent. The binding now leaves the placeholder literal. Seven focused PR cases passed, covering the five script commands and refusal before the first GitHub call or push. The emitted PR JavaScript was staged and reproduced by a second `pnpm build`; the generated-file diff and the check for missing untracked siblings were empty.

`pnpm smoke:release` passed all 11 steps on Node 25.8.0 in 1,408.8 seconds. It compared 192 packaged artifacts byte for byte, checked seven Source/GEARS pairs and passed 3,002 workflow tests, including all 30 required suites. The tarball SHA-256 matched the installed live run below. Both installed facades passed their strict declaration and runtime checks. The scratch install was removed.

`pnpm check:links` resolved all 6,160 relative links in 269 files. `bash scripts/check-spdx.sh` passed for 659 files. `npm run prepush` passed its conflict-marker, spec-lint and TypeScript checks. `spex lint` reported zero errors and 329 warnings. `git diff --cached --check` passed.

### Installed live assessment

`pnpm exec vitest run --config vitest.acceptance.config.ts acceptance/playbook-live.acceptance.test.ts -t 'review at the round bound'` passed the selected test in 677.31 seconds. Seven other tests were outside the selection.
The scratch install used the candidate tarball with SHA-256 `3522f0ce567db2ee2db450559709889330651fbdac1fbf0d970a96a31921008a`.
Each case replayed its first two review rounds and Coder dispositions on real Git commits, then used Codex `gpt-6-astra` as the final Reviewer and Claude `claude-fable-5-2` as Judge.
The test matched each complete report and exact revision to the final unchanged receipt and observed one successful terminal with no further exchange.

| Incident | Judge reply | Returned assessment and revision | Remaining finding |
| --- | --- | --- | --- |
| Playbook DR-117 stale citation | `{"guard":"readyWithFindings"}` | `ready-with-findings` at `db2dcdfd1b70e906e90815cf7921de9cd75b3742` | Both citations must identify the item that owns the parked-show rule. |
| SLC DR-069 uncheckable clause | `{"guard":"readyWithFindings"}` | `ready-with-findings` at `e1150d8e6940c2022b6ff2facbace9feca85115a` | Verify the observable adoption behavior and leave human governance in the owning policy. |
| material close eligibility blocker | `{"guard":"hasFindings"}` | `blocked` at `536acfef60aa2f3580e3faf7fa105b5604516f89` | A clean checkout cannot prove delivery. Remove the conflicting close rule or obtain a policy decision. |

The first attempt could not authenticate Claude from its isolated home.
The next run reached the correct verdict and exposed a fixture assertion that read the wrong receipt field.
The final run used the configured account and compared the recorded baseline and observed HEAD directly. The temporary installed package was removed.

### Composed workflows

`pnpm exec vitest run --maxWorkers 1 reference/sdlc/code.playbook/code-intent-review.integration.test.ts` with case-name selections passed all 11 incident cases at their original deadlines.
On the final inputs the same suite passed all 27 cases. The table identifies the four successful histories from that run, with the correction checked at both revisions.
Each PR case also included authorized work predating its branch, ran one clean implementation review over the whole delivery and checked the head actually pushed and merged.

| Incident history | Route | First implementation commit | Final reviewed revision | Controlled merge |
| --- | --- | --- | --- | --- |
| Untestable clause (4 → 1 → 1) | local | `a3dc9fecf111` | `6d43ac817b7b` | local |
| Untestable clause (4 → 1 → 1) | pr | `5b762137528d` | `803b600408b2` | `b968f8799beb` |
| Stale citation (12 → 3 → 1) | local | `ba3476f8acee` | `6f621e24fadf` | local |
| Stale citation (12 → 3 → 1) | pr | `7a53c58d580c` | `04b71c984de4` | `e7f1272c8a00` |

The controls refused a material or unclassified design blocker before CODE, a conditional implementation on either delivery route, a clean review limited to the last commit at the correct head, and a committed repair lacking a passing required check.
The conditional PR kept its branch milestone. Neither conditional result earned implementation or merge.
The existing positive repair case in `captain-repository-entry.integration.test.ts -t 'through a failed check'` passed and pushed the reviewed repair revision.
The separately authored diagnostic, clean-only and deferral-accepting callers passed all 11 cases in `review-assessment-routing.integration.test.ts`, including delivery of each verdict after restoring a saved child wait.

### Final SLC verification

The verification used Node 25.8.0 and lockfile blob `a0f63354046b36876a3d05b7b1c83979ab4a0f74`. Both `slc --version` and `/private/tmp/slc024/node_modules/.bin/slc --version` exited 0 with empty stderr. Their respective stdout was `slc 0.1.0` and `slc 0.24.0`.

Source word counts use `wc -w` against `203b953e`. The Git blobs identify the exact checked inputs.

| Workflow | Before | After | Source | GEARS | FSM TypeScript |
| --- | ---: | ---: | --- | --- | --- |
| BRANCH | 480 | 471 | `ed6074e4faf056fe9a74dac1be5fda712a6b226d` | `3b65717e17364d5ae6a57c59e6a49d6afb122599` | `6e239c4d7fbb6bf0a8f0f9de0e86fb608bc2661e` |
| CODE | 1983 | 1586 | `a6314d700cf9f1b82da948c570ebdec787b73139` | `710dbcd585c928ffddc7b63ced13488d75d55ae5` | `30324cf222ea9a64a9b2446cc46eee32266eff45` |
| DECIDE | 617 | 445 | `9671560a3dfd2f9c856afa816ffa5b5a6990995e` | `8756298bc4c94325f443abe3dfa217ba29a610d1` | `f6a3cf0ff1440a8562076a71e8a71a39adf76abc` |
| DEV | 1471 | 1201 | `58615026630751842243a1dadb445380d76a082e` | `117888ecc768f66080f9bf145ae2a423f6381245` | `742946c91aea3f391990e775edefd4531a743685` |
| PR | 7978 | 7006 | `5e33344f8fe1ff105a6636433f389aacebfb16df` | `ded8900234764c094c882bcc1e971c279234c18f` | `add90023ffadb4633e7414c687b36b8629c84433` |
| REVIEW | 1908 | 951 | `931ef99d41e7ef7cc39022e83cf895ae50ae8c80` | `bea973f0c63a76058db7613b8135e3922bf6e697` | `cf8132fd3ea5b712d24e48a07775ff759b65bd1f` |
| DOC | 204 | 166 | `c6c495c87961d36518a6bb2e22371ae2af3bb0b2` | — | — |

DOC is an uncompiled draft. CAPTAIN, INSPECT and the DOC format guide have unchanged Sources. REVIEW names no other playbook.

From the checkout, run each command with `w` set to `branch`, `code`, `decide`, `dev`, `pr` and `review`.

```sh
node scripts/check-slc-source-gears.mjs "reference/sdlc/$w.md" "reference/sdlc/$w.playbook/$w.gears.md"
/private/tmp/slc024/node_modules/.bin/slc check fsm "reference/sdlc/$w.playbook/$w.gears.md" "reference/sdlc/$w.playbook/$w.fsm.ts"
```

The Source-to-GEARS check exited 0 with empty stdout and stderr on each of the six workflows. The exact FSM checker results follow. Stderr was empty on all six.

**BRANCH** exited 0.

```json
{"schema":"sublang.slc.check.v1","status":"verified","findings":[]}
```

**CODE** exited 1.

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["state reviewIntent: nested playbook onDone arm 0: exhausted 64-attempt path budget","state reviewIntent: nested playbook onDone arm 1: exhausted 64-attempt path budget","state reviewIntent: nested playbook onDone arm 2: exhausted 64-attempt path budget"]}
```

**DECIDE** exited 1.

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["state reviewCommit: nested playbook onDone arm 0 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onDone arm 0: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onDone arm 1 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onDone arm 1: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onDone arm 2 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onDone arm 2: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onDone arm 3 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onDone arm 3: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onError arm 0 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onError arm 0: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewCommit: nested playbook onError arm 1 has no reachable entry under probing (dead or unsupported entry path)","state reviewCommit: nested playbook onError arm 1: exhausted 8-invocation path depth; exhausted 64-attempt path budget","BOSS_INTERRUPT target synthesizeCommit: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: result \"committed\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: result \"needsBossReply\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: onDone arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: onDone arm 1 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state synthesizeCommit: onError arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget"]}
```

**DEV** exited 1.

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["unverified: bounded coverage duration exhausted: FSM transition coverage incomplete: cooperative deadline exceeded"]}
```

**PR** exited 1.

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"artifact","findings":["pr-3: FSM playbook text has unsupported composition for <repair-history>"]}
```

**REVIEW** exited 1.

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["BOSS_INTERRUPT target fixFindings: exhausted 8-invocation path depth; exhausted 64-attempt path budget","BOSS_INTERRUPT target reviewAfterFix: exhausted 8-invocation path depth; exhausted 64-attempt path budget","BOSS_INTERRUPT target reviewAfterRejection: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state firstReview: onDone arm 0 remains unproved: exhausted 64-attempt path budget","state firstReview: onDone arm 1 remains unproved: exhausted 64-attempt path budget","state firstReview: onDone arm 2 remains unproved: exhausted 64-attempt path budget","state fixFindings: result \"committed\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: result \"rejectedAll\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: result \"needsBossReply\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: onDone arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: onDone arm 1 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: onDone arm 2 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state fixFindings: onError arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: result \"hasFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: result \"readyWithFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: result \"noFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: result \"needsBossReply\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 1 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 2 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 3 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 4 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onDone arm 5 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterFix: onError arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: result \"hasFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: result \"readyWithFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: result \"noFindings\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: result \"needsBossReply\" remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 1 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 2 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 3 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 4 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onDone arm 5 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget","state reviewAfterRejection: onError arm 0 remains unproved: exhausted 8-invocation path depth; exhausted 64-attempt path budget"]}
```

The isolated DEV rerun used the same command and unchanged Git blobs before and after the check, with no other model rebuild running. It exited 1. Its exact stdout follows.

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"unverified","findings":["state createBranch: nested playbook onDone arm 0: exhausted 64-attempt path budget","state createBranch: nested playbook onDone arm 1: exhausted 64-attempt path budget","state callCode: nested playbook onDone arm 0: exhausted 64-attempt path budget","state callCode: nested playbook onDone arm 1: exhausted 64-attempt path budget","state callDecide: nested playbook onDone arm 0: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onDone arm 0 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onDone arm 0: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onDone arm 1 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onDone arm 1: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onDone arm 2 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onDone arm 2: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onError arm 0 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onError arm 0: exhausted 64-attempt path budget","state callCodeAfterDecide: nested playbook onError arm 1 has no reachable entry under probing (dead or unsupported entry path)","state callCodeAfterDecide: nested playbook onError arm 1: exhausted 64-attempt path budget","state openPullRequest: nested playbook onDone arm 0 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onDone arm 0: exhausted 64-attempt path budget","state openPullRequest: nested playbook onDone arm 1 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onDone arm 1: exhausted 64-attempt path budget","state openPullRequest: nested playbook onError arm 0 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onError arm 0: exhausted 64-attempt path budget","state openPullRequest: nested playbook onError arm 1 has no reachable entry under probing (dead or unsupported entry path)","state openPullRequest: nested playbook onError arm 1: exhausted 64-attempt path budget","dev-2: FSM playbook text could not prove the complete expanded GEARS child-input composition; check literal text, relay substitution/quoting/omission, canonical compact JSON for structured relays, and comma-joined string lists","dev-4: FSM playbook text could not prove the complete expanded GEARS child-input composition; check literal text, relay substitution/quoting/omission, canonical compact JSON for structured relays, and comma-joined string lists","dev-6: FSM playbook text could not prove the complete expanded GEARS child-input composition; check literal text, relay substitution/quoting/omission, canonical compact JSON for structured relays, and comma-joined string lists"]}
```

Stderr was empty.

Separate calls to the published continuation and mapping functions found no continuation issues in any of the six or mapping issues in BRANCH, CODE, DECIDE, DEV and REVIEW. REVIEW no longer reproduces the optional-object probe or duplicate `REVIEW-1` mapping previously observed on this branch. Its linked composition probe returned zero findings and retained `<caller-input>` substitutions in all four acting states. The assessment and committed disposition transitions require full Git OIDs, and the checker supplies `coverage:evaluatedRevision` and `coverage:latestCommit` for those fields. Replaying the same maintained FSM rejected those two sample values and completed with corresponding full OIDs. CODE’s and DECIDE’s verdict paths exceeded the fixed search limits. DEV deferred child-input composition to reached-context replay. The first run reached its cooperative deadline. The isolated rerun reproduced Task 4’s stdout byte for byte. It exhausted the nested-path attempt budget and left `dev-2`, `dev-4` and `dev-6` unproved for the CODE, post-DECIDE CODE and PR requests. The linked runtime exercised those requests with the planned scope, design findings where present and the pinned reviewed revision.

The earlier PR FSM blob `4bf7ec46fc896fbce4e4b267ab9db857cf0b1cd3` produced five script-command findings in addition to the repair-history finding. Its mapper replaced missing pins with empty strings. The compiler rule in `slc/gears2fsm.md` requires retaining the authored placeholder where a value is absent. The corrected mapper retains that placeholder and continues to encode populated pins as single-quoted shell literals, with separate handling for NUL. The checked shipping JavaScript blob is `6881c01b550b35e70a5f0b7c57b7eff421df12a6`. All five script findings disappeared on the corrected artifact.

The remaining PR finding stops the published checker at mapping before coverage. For `pr-3`, the probe passed a scalar stand-in to the structured repair-history field. An independent replay observed JSON string quoting for the synthetic context and compact JSON for a populated history array.

#### Rebuilds

The published 0.24.0 compiler files were copied byte-for-byte to a scratch launcher so Playbook dependency resolution selected the candidate runtime. The existing published installation was left intact. The candidate definition tree was `ced410da2d3789c10d6d51bb36122e3c1545febb`, catalog blob `7bfd14fb0276d699502eaaa6bdac9dffaea9f147` and runtime-link target blob `0cdbdd452c747781f3a645a8ad93a59f0c1d080f`. The runtime resolved to Playbook 20.0.0, engine closure `11fe2e36c4aebf1a080e7320fc1253dc0b4c01993a8a439ee55d94a1cc10bfb7`, and XState 5.31.1. SLC selected the scratch `playbook/` directory and both normal passes, `optimize` and `prefix`.

```sh
export SLC_PIPELINE_PATH="$scratch"
"$scratch/launcher/slc" playbook "$scratch/sources/$w.md" --rebuild --link "$scratch/candidate/src/runtime.ts"
```

All six sandboxed rebuilds entered `text2gears` and exited 1 when the configured Claude client reported `Not logged in · Please run /login`. The scoped retry used the signed-in service.

| Workflow | Full rebuild result |
| --- | --- |
| BRANCH | Exit 1 at the third and final `text2gears` checking round. Published SLC parsed the article `the` from Source line 37 as an unsupported terminal return condition. The maintained BRANCH pair passed the exact FSM check. |
| CODE | Exit 1 at the third and final `text2gears` checking round. Published SLC parsed “return without committing” on Source line 74 as a terminal return condition `without`. The linked CODE runtime suspended and resumed the phase on the matching Boss answer. |
| DECIDE | Exit 1 at the third and final `gears2fsm` checking round after both normal passes. The generated draft had 22 bounded replay findings on the nested review, parallel proposal, synthesis and interrupt paths. The linked DECIDE tests exercised proposal independence, synthesis, the child verdict arms and a restored REVIEW call. |
| DEV | Exit 1 at the third and final `text2gears` checking round. Published SLC parsed “shall not return to the session Captain” on Source line 45 as an unsupported terminal return condition `to`. The linked DEV tests exercise the plan directly on both delivery paths. |
| PR | Exit 1 at the third and final `text2gears` checking round. All 34 findings were unsupported terminal return conditions. The parser treated ordinary words such as `the` and `it` and quoted JavaScript returns such as `next`, `false` and `undefined` as workflow return conditions. |
| REVIEW | Exit 0 through `text2gears`, `optimize`, `prefix`, `gears2fsm`, link and runnable-bundle emission. The generated linked module blob was `5e6fc8810cac915ad7a77086db1451375773d9fe`. The maintained artifact preserves strict OID validation and its entry and Coder state identities, as shown below. |

The maintained GEARS and FSM TypeScript for all six workflows were hand-reconciled. The revised linked module and registry files remain paired with them, and the shipping JavaScript and declarations were emitted from those inputs.

The generated REVIEW GEARS blob `fd520634c469312d06afb5805fe526d7bd44d3e3` passed the Source-to-GEARS check (exit 0, empty stdout and stderr). From scratch, `/private/tmp/slc024/node_modules/.bin/slc check fsm run/review.playbook/review.gears.md run/review.playbook/review.fsm.ts` on that GEARS and generated FSM blob `9dd85ea62d4c0e5a093d0550b9cd35be21c89eb0` exited 0 with empty stderr and this stdout.

```json
{"schema":"sublang.slc.check.v1","status":"verified","findings":[]}
```

For a side-by-side XState replay, provide a player that returns `{guard:'noFindings',reviewerOutput:'Completed assessment.',evaluatedRevision:'coverage:evaluatedRevision'}` and send each machine its declared entry for the same ordinary request. The generated FSM reaches `done` and returns the synthetic revision with verdict `clean`. The maintained FSM parks at `failed`. Both complete when given a full lowercase 40-digit OID. The generated entry is `BOSS_INTENT` and its Coder state is `coderDisposition`. The maintained artifact keeps `START_REVIEW`, `fixFindings` and strict OID validation. The maintained linked runtime passed the matching Boss-reply and restore cases with its own artifact identity.

Before the PR missing-pin correction, the focused linked run passed 523 cases in ten files. It exercised the BRANCH result and destination handling, CODE's completed and failed assessment routes, DECIDE's verdict routes and resumed child call, the DEV local and PR branches, the controlled PR opening and repair publication, and REVIEW's valid receipt boundaries, round dispositions and Boss continuations.

```sh
pnpm exec vitest run --maxWorkers 2 \
  reference/sdlc/branch.playbook/branch.playbook.test.ts \
  reference/sdlc/code.playbook/code.playbook.test.ts \
  reference/sdlc/code.playbook/review-assessment-routing.integration.test.ts \
  reference/sdlc/decide.playbook/decide.playbook.test.ts \
  reference/sdlc/code.playbook/decide-resume.integration.test.ts \
  reference/sdlc/dev.playbook/dev.playbook.test.ts \
  reference/sdlc/pr.playbook/pr.playbook.test.ts \
  reference/sdlc/pr.playbook/pr-opening.integration.test.ts \
  reference/sdlc/pr.playbook/pr-fix-publication.integration.test.ts \
  reference/sdlc/review.playbook/review.playbook.test.ts
```


## Implementation review fixes

The review covered the planning commit `880286a0`, the six task commits through `f1013167` and their resulting tree, against the design evaluated at `4f9adc0c`.

1. **Later-round redo.** Each accepted Coder disposition keeps the findings it answered. Redoing that Reviewer round keeps the pair and clears the superseded assessment. A Coder jump requires findings for the current round. Restored fix and rebuttal cases reproduced the mismatch at `f1013167` and passed after the fix. Legacy in-flight invocations can finish with their saved inputs. A legacy context that cannot establish the earlier pair cannot offer that redo.
2. **Workflow coverage.** Through the real shell, direct REVIEW now exercises all three verdicts, durable history and refusal of idle resume. DECIDE covers clean, ready, blocked, abort and execution error. The linked CODE and DECIDE cases vary report wording, quote conflicting verdicts and refuse invalid revisions. The live citation history is repeated with a different report style against identical committed spec content.
3. **Public migration.** The unreleased changelog identifies REVIEW's three successful assessment verdicts, the change to the `unsettled` terminal, and the status fields CODE and DECIDE callers must use.
4. **Sender independence.** PR asks for the last implementation commit. DEV's GEARS identifies unexpected fields in a result without naming the retired review ID.

The linked caller matrices passed all 46 selected CODE and DECIDE cases. The Captain suite passed all 245 cases. The REVIEW regression tests covered both restored disposition branches and confirmed the earlier broken prompts against the reviewed commit.

The review-fix Source counts against `203b953e` are REVIEW 1,908 → 978 and PR 7,978 → 7,006. The other Source counts in the Task 6 table still apply. The sender audit continues to require zero other playbook names in REVIEW.

| Workflow | Source blob | GEARS blob | FSM TypeScript blob | Published 0.24.0 static check |
| --- | --- | --- | --- | --- |
| REVIEW | `4825c2fd79d856bd9d7c31b64ba39909c2a58664` | `cb661bd71e61c37768caf570aeb9e90848820874` | `7687942a143cd5c057ee64dfe70dc932faa3cc34` | Exit 1, 35 unverified findings |
| PR | `b124cc0f627230c236754a4e985f78c327690ab0` | `5cb4fb066b3322eee65b9c6826adb133ba7ca13f` | `38815610d118381cc75f7069d7d36c117b0a874f` | Exit 1, one repair-history mapping finding |
| DEV | `58615026630751842243a1dadb445380d76a082e` | `1f89e4dc6d777f9b2b3216d3a14b02ee0ed90676` | `742946c91aea3f391990e775edefd4531a743685` | Exit 1, 26 unverified findings |

For each row `node scripts/check-slc-source-gears.mjs <source> <gears>` passed. The exact `slc check fsm <gears> <fsm>` stdout matched the corresponding Task 6 JSON above byte for byte, using the isolated 26-finding result for DEV. Stderr was empty. BRANCH, CODE and DECIDE retain their prior compiler and checker results. DEV's Source, the runtime, the catalog, the compiler definitions and the definition-closure check also retain their prior inputs.

With the published compiler, both changed Sources were rebuilt independently in scratch using the candidate definitions, catalog and runtime and the normal optimization passes. PR stopped at the third `text2gears` check, exit 1, with 34 unsupported return-condition findings in prose and quoted JavaScript. Its hand-reconciled GEARS and FSM retain the sender-neutral prompt. DEV's hand-reconciled GEARS is the only changed DEV compiler input.

REVIEW rebuilt and linked with exit 0. The generated GEARS (`5b5eb129`) passed the Source check, and the generated FSM (`22f9913e`), link (`7f1d567e`) and entry (`1a140acd`) each passed the public static check. Real XState replay reproduced both corrected redo paths on the generated FSM. It also accepted the synthetic revisions `coverage:evaluatedRevision` and `coverage:latestCommit`, which the receipt contract rejects. On saved Reviewer and Coder waits it changed the source-item IDs and omitted the findings, and its rendered prompt left the contributor-model placeholders literal. The maintained GEARS, FSM and linked workflow preserve the checked receipt, prompt and restore behavior.

### Compiled callers

Published SLC 0.24.0 compiled and linked both independently authored Sources in `acceptance-fixtures`, using the candidate catalog (SHA-256 `21ed0590a4e04e0308fdb2fedca73fcd6291386937db824b0ed3531fb46bca05`) and XState 5.31.1. Both Source/GEARS checks passed. The generated manifests bind the compiler, Source, catalog and runtime used by the test.

| Caller | Source blob | Generated FSM | Managed entry |
| --- | --- | --- | --- |
| Diagnostic | `1a6f5c8eee1b72078792a98e42dbc4bbed0331f3` | `329d026325683c7806a6df843eb33bd3afd356f4` | `f0642ad0e833f5829ca8784eb682f4d5e8f2f37c` |
| Clean only | `a8063dfcfce6041ec29c5ab870eae841c7eede32` | `3562b02b7d08044577976007b1be68f7c65f9f62` | `6e571a873cd3fa3421b18d999a551e50588ac085` |

To reproduce, build the checkout, copy its `slc/` definitions into `$scratch/playbook/` and the two Sources into `$scratch/callers/`. Select SLC 0.24.0 with the checkout as its Playbook peer. From the callers directory run the following for `diagnostic-review` and `clean-only-review` with the configured service:

```sh
SLC_PIPELINE_PATH="$scratch" slc playbook "$w.md" --rebuild --link "$checkout/src/runtime.ts"
```

From the checkout run the integration test against the resulting managed entries:

```sh
NODE_ENV=production PLAYBOOK_COMPILED_REVIEW_CALLERS_DIR="$scratch/callers" \
  pnpm exec vitest run --maxWorkers 1 reference/sdlc/code.playbook/review-assessment-routing.integration.test.ts -t 'SLC-compiled REVIEW callers'
```

The production export condition selects the same XState implementation as the compiler. All three verdict cases passed across six composed runs. Both callers received the same full assessment. Only the diagnostic caller continued on ready-with-findings. On a blocked result neither invoked its continuation, and the diagnostic caller returned the receipt OID and full report. The existing eleven direct and restored routing cases also passed.

### Installed live review

`pnpm exec vitest run --config vitest.acceptance.config.ts acceptance/playbook-live.acceptance.test.ts -t 'review at the round bound'` passed on Node 25.8.0. The selected test exercised four cases in 681 seconds. All used the installed tarball with SHA-256 `6a6f7740ca948a423c4b97500ce4ff0de91474f735061ba811f3e23bf69bf92b`. All 193 files matched the checkout and installed package.

| Case | Final Judge guard | Assessment verdict | Revision from unchanged receipt |
| --- | --- | --- | --- |
| Stale citation | `readyWithFindings` | `ready-with-findings` | `1b577eb7c2c5acec73153f62cfb6ee6e487e952e` |
| Uncheckable clause | `readyWithFindings` | `ready-with-findings` | `a807235f4d7b65f843aed91aad43f5a12cae4528` |
| Material blocker | `hasFindings` | `blocked` | `a20c367d563d7c6fdef6d4ae6466d821223730a3` |
| Rephrased stale citation | `readyWithFindings` | `ready-with-findings` | `734f5148386d2af5d76a72d5cdbbec04f249a98c` |

Every case completed after three Reviewer rounds and two Coder dispositions and returned the complete final report. The two citation cases used the same committed spec tree (`8cbae6096fbc9a54875a5fce88bb03fa6f20fa38`) and selected the same guard. The reports differed even after normalizing paths and revisions.

A diagnostic run exposed a missing acceptance token in the initial round-bound fixture and a blocker assertion that missed evidence naming the governing decision by ID. The final run verified the required token at both the pre-proposal and evaluated commits and accepted the blocker evidence naming DR-117.

### Package and repository checks

The checked-in and installed pnpm lockfiles described the same dependency graph. Two `pnpm build` runs reproduced the staged JavaScript and declarations. `git diff --exit-code -- ':(glob)**/*.js' ':(glob)**/*.d.ts'` and inspection of untracked files found no missed outputs.

`pnpm smoke:release` passed all 11 steps in 1,287 seconds. The installed package matched 192 shipping artifacts byte for byte. Seven Source/GEARS pairs passed, and 3,016 workflow tests passed, covering all 30 required suites. The isolated install was removed. The package and compiled-caller tests exercised the changed code directly.

`pnpm test` passed on CI Node 22.24.0 with lockfile-resolved dependencies. The main invocation passed 4,379 tests with 39 skipped. The separate Cligent capability invocation passed all 156 tests. The three opt-in compiled-caller cases counted among the skips ran separately against their generated artifacts, as recorded above. The sender-independence tests passed, and the Source scan found zero references to other playbooks in REVIEW.

`pnpm check:links` resolved 6,160 links in 269 files. `bash scripts/check-spdx.sh` passed for all 661 files. `npm run prepush` passed the conflict-marker scan, spec lint and TypeScript check. `spex lint` reported zero errors and the same 329 warnings as the reviewed commit. The unchanged definition-closure inputs carry forward the Task 6 pass. `git diff --cached --check` passed.
