<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-131: Implement caller-independent review

## Status

Implementation is pending on `fix/review-bound-does-not-fail-dev`.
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

1. [ ] **Remove conditional delivery and PR follow-up recording.** Have DEV require a clean implementation for both routes, request review of the full authorized delivery, and pass that reviewed scope with the clean result to PR. In PR remove the report relay, pending-report swap, body recorder and recording-failure terminal. Require the same clean, verified candidate for every sender and ask for the full delivery scope on repair. Update the affected delivery predicates, public PR output, milestone evidence and controlled GitHub tests together. Preserve publication, wait, repair, merge and local-update safeguards. DR-118 records the larger PR simplification for a separate change.
2. [ ] **Remove the host's review-report channel.** Remove report-specific events, Boss reply projection, save/retry handling and persistence from Captain, the CLI and session recovery, including their package entries and smoke probes. Preserve ordinary worker evidence, receipts, bounded history, saved-machine compatibility and delivered-close behavior. Exercise the real shell and session store across interruption and restore.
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
