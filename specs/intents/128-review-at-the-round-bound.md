<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-128: Continue DEV with verified review handoffs

## Status

Coder completed all eleven tasks on 2026-12-09.
Boss accepted the direction of [DR-118](../decisions/118-review-at-the-round-bound.md) at `5473fa5f` and assigned its four outstanding findings to Task 1.
The independent REVIEW covered the entire implementation, including the Task 1 spec corrections.
Its second round on `020e3793` confirmed findings 1, 3, 4, 5 and 7 were resolved. The remaining parts of 2, 6 and 8 and the new finding 9 await the Reviewer’s verdict on this fix.
Boss retains acceptance and manual publication.

## Intent

Let one unattended DEV run finish when the third review finds the work ready for its next step with a checkable obligation.
Keep the three-round limit and stop on any blocker.
Tell Boss which design corrections CODE verified and where delivery recorded any open implementation follow-up.
Work locally on `fix/review-bound-does-not-fail-dev` for Boss to publish by hand, without branching, opening a PR, releasing, tagging or changing the version.
Keep the IDE’s `.gitattributes`, `spex.yaml`, `spex.lock` and `spex-packages/` out of every commit.

## Deliverables

- [x] One first implementation commit settling findings 10, 11 and the remaining parts of 6 and 9 from the review of `58ce3809`, `bde3d6e0` and `5473fa5f`.
- [x] Matching specs, compiler definitions, public workflow contracts, maintained sources, GEARS, compiled machines, linked runtimes, registries and shipping files.
- [x] Receipt-backed reporting to Boss for blocked reviews, verified design corrections and implementation follow-ups recorded locally or on a PR, including after interruption.
- [x] Passing compiled-machine regressions for both incidents, their blocking controls, and live acceptance with the configured Reviewer and Judge.

## Tasks

Each numbered task is one commit. Include its integration tests and any necessary refinement of the owning specs.
For each workflow, update any changed public contract in `slc/workflow-contracts.json` before compiling against it, refresh the affected compiler input pins, and keep its Source, GEARS, FSM, linked module, registration and generated siblings together.

1. [x] **Settle the final design review.** Use the round-three Reviewer report in Spex session `ab937deb-75df-4d24-8cd1-f1cecf64c891`, replay sequence 1015. Reconcile DR-118 with the corrected items and record each disposition and its location in this commit.
   - **10.** In [[playbook-68](../packages/playbook.md#playbook-68)], take the design report’s revision from conditional DECIDE’s `evaluatedRevision`, carry it unchanged in `verify-design`, and use conditional CODE’s `finalEvaluatedRevision` for the implementation report.
   - **11.** In [[playbook-cli-109](../packages/playbook-cli.md#playbook-cli-109)], register both `firstReview` and `firstReviewUnclassified` as `existing-work`. Add the verification assertion that direct REVIEW on an unborn HEAD stops before its first Reviewer call.
   - **6.** Define the confirmation phase by phase in [[compiler-optimization-4](../packages/compiler-optimization.md#compiler-optimization-4)]. Source names the pending report and publication pins confirmed by a zero exit. text2gears preserves the requirement. The optimizer annotates the zero-exit `Results:` bullet within the two-bullet script contract. gears2fsm binds the closed `confirmOnZero` shape from the command’s raw values, and link emits and checks it. Widen the package Intent and its map summary.
   - **9.** Limit the recording assertion in [[playbook-51](../packages/playbook.md#playbook-51)] to the declared confirmation, consuming the pending report once, and skipping the invocation on a clean route. Leave durability with its existing Captain, recovery and runtime tests. Remove the unsupported merge body-read assertion. Extend the compiler-results Intent to cover gears2fsm and link.
2. [x] **Bind the producing Reviewer exchange.** Implement the named physical-boundary source through the SLC definitions, materializer and shared runtime. Exercise live and restored exchanges, renamed fields, false or missing evidence, and existing artifacts without the annotation. [[compiler-results-22](../packages/compiler-results.md#compiler-results-22)]
3. [x] **Compile nested review handoffs.** Implement the caller’s framed text and the child’s one-time typed entry. Test direct requests, literal escaping, malformed nested input, continuation and restore through the real call bridge. [[compiler-nested-calls-5](../packages/compiler-nested-calls.md#compiler-nested-calls-5)]
4. [x] **Persist review evidence.** Extend progress, session snapshots, interrupted reports and CLI/SDK transfer for immutable source events, dispositions and reported identities. Test old records, atomic saves, retries, withheld replies and recovery without a saved position. [[recovery-18](../packages/recovery.md#recovery-18)]
5. [x] **Confirm script publication.** Carry Task 1’s zero-exit declaration through optimization, compilation, linking and the step-record port. Test that only the acknowledged matching result and event can advance a restored recording step. [[playbook-runtime-116](../packages/playbook-runtime.md#playbook-runtime-116)]
6. [x] **Implement the bounded REVIEW verdict.** Update REVIEW and both repository entries. Cover clean, ready and unsettled terminals, standalone kind inference, caller-declared next steps, receipt-bound reports, and the independent first-commit and final-revision check for inherited design findings. [[playbook-34](../packages/playbook.md#playbook-34)] [[playbook-62](../packages/playbook.md#playbook-62)]
7. [x] **Pass reviewed designs through DECIDE.** Declare the design review’s next step and return the complete eligible report with its source and design revision. Test clean success, conditional success and failure propagation. [[playbook-22](../packages/playbook.md#playbook-22)]
8. [x] **Settle design findings in CODE.** Account for every inherited item in the first actual implementation commit on new IR, existing IR and direct paths. Have CODE’s single review verify that commit and the delivered revision. Check the witness on both success variants and stop on missing corrections or verification. [[playbook-67](../packages/playbook.md#playbook-67)]
9. [x] **Record implementation follow-ups in PR.** Implement and test pinned body recording and readback for new and reused PRs and CI repairs. Cover failed recording, interrupted saves and a clean repair after a conditional opening. [[playbook-45](../packages/playbook.md#playbook-45)] [[playbook-46](../packages/playbook.md#playbook-46)]
10. [x] **Report sources and dispositions to Boss.** Bind accepted REVIEW, CODE, PR and local delivery evidence to the durable events. Render each owed report and its disposition once in the settled reply, including fallback and restored replies. Check that Captain prompts retain their evidence bounds. [[playbook-captain-104](../packages/playbook-captain.md#playbook-captain-104)] [[playbook-captain-106](../packages/playbook-captain.md#playbook-captain-106)]
11. [x] **Connect DEV and prove both incidents.** Wire the design and implementation handoffs through DEV’s local and PR paths. Add the composed regressions and live cases below, run Verification on the final implementation inputs, and record commands and results for the single independent REVIEW of the entire intent, including Task 1.

## Verification

- Run `pnpm test` with lockfile-resolved dependencies. In the compiled DEV → DECIDE → REVIEW → CODE → REVIEW chain, use real Git and scripted exchanges for both Playbook [DR-117](../decisions/117-close-a-delivered-run.md)’s 12 → 3 → 1 stale citations and SLC DR-069’s 4 → 1 → 1 untestable clause. For each, require two design dispositions, automatic CODE entry in the same DEV run, the actual correction in the first implementation commit and final tree, one independent CODE review, and Boss’s complete report with the correct revisions. [[playbook-66](../packages/playbook.md#playbook-66)] [[playbook-captain-102](../packages/playbook-captain.md#playbook-captain-102)]
- In that suite, exercise mixed, unclassified and disputed third-round blockers, stale verification, a missing or mismatched design witness, and an older clean-only caller. Check that no downstream work starts on failure. For delivery, use controlled GitHub responses and local delivery fixtures to verify the reported URL and head or settled Boss reply, the still-open correction, and one recording after restore. [[playbook-35](../packages/playbook.md#playbook-35)] [[playbook-51](../packages/playbook.md#playbook-51)] [[playbook-captain-103](../packages/playbook-captain.md#playbook-captain-103)]
- Run `pnpm build`. With the intended shipping files staged, repeat the build, run `git diff --exit-code -- ':(glob)**/*.js' ':(glob)**/*.d.ts'` and check for untracked emitted siblings. For each changed workflow, substitute its ID in `node scripts/check-slc-source-gears.mjs reference/sdlc/<id>.md reference/sdlc/<id>.playbook/<id>.gears.md`. Run `pnpm check:links`, `bash scripts/check-spdx.sh` and `npm run prepush`.
- On the built candidate, run `pnpm exec vitest run --config vitest.acceptance.config.ts acceptance/playbook-live.acceptance.test.ts -t 'review at the round bound'`. Add cases under that selector using the installed workflows and the configured real Reviewer and Judge. Supply committed scopes with each recorded leftover and a material blocker at round three. Require both eligible handoffs and the blocking stop to execute, with no fourth round, and record the actual verdicts.

The composed Git regressions verified the first implementation commit, final tree and Boss reply for both incident sequences.
On the installed first review fix (`020e3793`), the live Reviewer and Judge handed the stale citations at `e36fa027` and the untestable clause at `67e3bc08` to CODE and stopped the material delivery-proof conflict at `b805b579`.
On the installed second review fix, the two incident fixtures reached `passedWithFindings` at `bbd48538` and `2b0fe286`, respectively. The blocker reached `unsettled` at `13ad02e7`. All three verdicts came at round three after two Coder dispositions.
