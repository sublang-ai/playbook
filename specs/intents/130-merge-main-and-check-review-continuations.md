<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-130: Merge main and check REVIEW continuations

## Status

Task 1 merged the branch tip `2ae27c54` (the plan over `f563b39d`) with the fetched `origin/main` tip `1eeff496` on `fix/review-bound-does-not-fail-dev`, from merge base `296712a2`.
Task 2 and the independent review of both tasks remain pending.

## Intent

Bring main’s delivered-run close and the branch’s bounded review handoffs together in a local merge commit.
Determine whether the five REVIEW continuation findings from released SLC 0.24.0 describe a reachable runtime exception, and correct the responsible behavior or document the required checker change.
Boss retains publication; this work uses the current branch without a rebase, pull request, release, tag or version bump.

## Deliverables

- [x] A two-parent merge preserving both changes, main’s numbering and every citation’s intended target.
- [ ] A code-backed disposition for all five REVIEW states, with a linked-machine regression and fix for any real throw, or the requested SLC probe note for a checker limitation.
- [ ] One independent review of the merge and the diagnosis outcome together.

## Tasks

1. [x] **Merge and reconcile.** Fetch `origin/main`, record both tips, and merge it into the current branch with `git merge --no-ff --no-commit origin/main`. Resolve all conflicts, including the 19 at the planned tips. Reconcile the decisions, spec packages, map, implementation and tests; regenerate shipping JavaScript and declarations from the resolved sources. Preserve delivered-close eligibility and reporting on the bounded review paths, including conditional success and failure. Keep main’s assigned IDs. Compare additions since the merge base and released reservations under [[meta-11](../meta.md#meta-11)] and [[meta-12](../meta.md#meta-12)]. At the planned tips, renumber this branch’s `playbook-captain` items 99–101 to 104–106 and its `playbook-runtime` items 112–113 to 116–117, respectively. Repoint citations, anchors and test references by the concern they name under [[meta-16](../meta.md#meta-16)]. Check DR and IR numbers by record kind under [[meta-22](../meta.md#meta-22)]; no record collision exists at the planned tips. Commit the resolution as the merge itself. Keep the IDE’s `.gitattributes`, `spex.yaml`, `spex.lock` and `spex-packages/` out of every commit.
2. [ ] **Diagnose the REVIEW continuation inputs.** Trace `firstReview`, `firstReviewUnclassified`, `fixFindings`, `reviewAfterFix` and `reviewAfterRejection` from their linked entries through a Boss question and answer. Compare the runtime context supplied to each `invoke.input` with the released checker’s probe context. If a supported continuation throws, reproduce the exception on the linked machine before fixing its cause; commit the regression, fix, affected specs and shipping artifacts together. If the probe creates an unreachable input, write the exact required SLC change to `/Users/basicthinker/Projects/SubLang/.spex-rsi/slc-review-continuation-probe.md`. Include the offending input, its runtime counterpart, the responsible checker code, the proposed algorithm and a regression that still detects a genuinely broken continuation. Record the evidence and outcome in this IR. Other workflows’ static findings are outside this task.

## Verification

- Verify the merge parents against the recorded tips with `git rev-list --parents -n 1 <merge>`. Compare the merged package headings and numbered record filenames with both parents and the public release tags. Inspect references to each reused or reassigned number in specs, tests and other tracked text; confirm that each points to the same concern as on its originating side. Run `spex lint`, `pnpm check:links` and `git diff --cached --check`.
- Run `pnpm build`, stage the intended shipping outputs and repeat the build. Check `git diff --exit-code -- ':(glob)**/*.js' ':(glob)**/*.d.ts'` and check for untracked emitted siblings. Run `pnpm test` with the lockfile dependencies and `npm run prepush`. Verify both incident handoffs, the blocking stop, delivered-close eligibility and reopen behavior. Exercise a conditional CODE success with its report and delivery proof, and a stopped run with an unmerged PR; confirm that Boss receives the appropriate evidence and close is offered only with completed delivery.
- With the same published `@sublang/slc@0.24.0` executable, Node version and dependencies, run `slc --version` and `slc check fsm reference/sdlc/review.playbook/review.gears.md reference/sdlc/review.playbook/review.fsm.ts` on isolated copies of `f563b39d`, the fetched main parent and the merged candidate. Record the input blob IDs, exit status, stdout and stderr for each. Repeat on the final inputs if a fix changes them.
- Drive the linked REVIEW machine using scripted players and Judge, starting through the ordinary and declared nested entries as applicable. For each named state, reach it by valid transitions, park on its question, deliver the matching Boss answer and inspect the resumed player input or exact exception. Include a valid inherited design report and its first-commit pin, and ordinary input without a report. Run `pnpm exec vitest run reference/sdlc/review.playbook/review.playbook.test.ts reference/sdlc/review.playbook/review.gears-fsm.test.ts`. For a checker-only outcome, verify the note at the requested path against the released probe and the observed linked-machine behavior. For a runtime fix, show the linked regression failing before the fix and passing afterwards.
- After both tasks, review the merge resolutions and the diagnosis, including the external note if written, in one independent review.
