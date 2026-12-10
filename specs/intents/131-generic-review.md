<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-131: Implement caller-independent review

## Status

Tasks 1–5 are complete on `fix/review-bound-does-not-fail-dev`. Task 6 is next.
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
3. [x] **Put instructions with the workflow that owns them.** Have DECIDE and CODE send their criteria and checks in the ordinary request text, and DEV state how it will use the design and assign any settled correction. Put the simplicity instruction once in DECIDE's shared proposal prompt. Consolidate repeated CODE and DEV instructions. Simplify BRANCH's destination input and the draft DOC's repeated commit and review instructions. Audit CAPTAIN, INSPECT and the DOC format guide too. Record any remaining case-specific duplication with its proposed simpler form.
4. [x] **Switch REVIEW and its callers together.** Replace framed entry and mode-specific prompts with one ordinary request and the exact `{verdict,evaluatedRevision,reviewerOutput}` result. Implement the rounds, final states, four CODE and DECIDE result statuses, and retention declarations in the workflow contract [[playbook-41](../packages/playbook.md#playbook-41)]. Update the public catalog and dependent guards in the same commit. Remove the typed relay and design witness from DEV and the matching predicates in PR. Carry the design report to the first task in ordinary text and rely on CODE's single review of the entire scope. Update registry and catalog descriptions with the new interface. Exercise real direct and nested calls, including restored waits, malformed results and control-plane failures.
5. [x] **Remove the unused compiler and runtime protocol.** Remove the handoff codec and exports, private nested-entry event, physical-boundary field mapping, and script confirmation and checkpoint fields. Reconcile the four SLC definitions, materializer modes, definition closure inputs, package files, declarations and release smoke probes with DR-118. Preserve generic call correlation, effect reconciliation, script exit handling and unrelated fixes. Test what the installed package exports and what the compiler and linker accept.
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
