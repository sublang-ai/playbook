<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-138: Recognize pull request delivery

## Status

Planned on `recognize-pr-delivery` at `bcc0619e` (2026-12-14).
The design comprises `7ad034aa`, `d2f2dcff` and `bcc0619e` over `7807f4a9`.
The request reports three nonblocking findings from round three.
The available review text ends at round two, so task 1 records three corrections reconstructed from the reviewed contracts.
Task 1 applied the three reconstructed corrections to the specs.
Task 2 added live guard admission and the reading instructions.
Task 3 applied guard admission to recovered outcomes and preserved the invocation, evidence and fences on refusal.
Task 4 added the stopping-turn explanation and grounded later diagnosis in the run's delivery evidence and available controls.
Tasks 5–8 remain open, including verification against the final implementation.

## Intent

Implement [DR-122](../decisions/122-pr-follows-github.md) and [DR-123](../decisions/123-check-the-outcome-before-delivery.md) in the unreleased 21.0.0.
An opening call that publishes, reuses or goes beyond its assignment should continue from the delivery GitHub shows.
Boss should be able to see what stands, act on a genuine stop and close proved delivery without repeating work.

## Deliverables

- [x] Three spec corrections with evidence in the task 1 commit.
- [x] Guarded live and recovered outcomes, actionable stop reports and preserved delivery closure.
- [ ] Pipeline-generated PR workflow with early auto-merge, exact confirmation and scripted integration coverage of every opening state.
- [ ] Verified 21.0.0 candidate, final evidence for all three corrections, changelog and corrected-pack checklist.

## Tasks

Each task is one commit.
Keep the affected specs, tests and shipping files in sync within the owning task.
Use the repository pipeline for every affected playbook and never hand-edit compiled output.
For each rebuild, record `slc --version` and copy this checkout's `slc/` contents into `$scratch/playbook/`.
From a scratch directory containing the Source, run `SLC_PIPELINE_PATH="$scratch" slc playbook "$id.md" --rebuild --link "$checkout/src/runtime.ts"` with normal optimization, where `$checkout` is the absolute repository root and `$id` is the workflow name.
Record the selected inputs, command, stages and SHA-256 hashes of the inputs and generated files.

1. [x] **Settle the three review corrections in the specs.** Record each disposition and its item locations in the commit.
   - Extend the opening identifier cases in [[playbook-51](../packages/playbook.md#playbook-51)] to both arms of [[playbook-49](../packages/playbook.md#playbook-49)], including normalization, correction and routing to read-only confirmation for `reportedMerged`.
   - Make the fixed English explanation explicit in [[playbook-captain-102](../packages/playbook-captain.md#playbook-captain-102)] and verify it alongside a reply in Boss's language in [[playbook-captain-103](../packages/playbook-captain.md#playbook-captain-103)], with the fallback reason stated once.
   - Clarify the distinction between the `no-action` reconciliation result and the parked invocation's published `judge-failed` cause in [[playbook-runtime-79](../packages/playbook-runtime.md#playbook-runtime-79)]. Align the saved-result assertions in [[recovery-11](../packages/recovery.md#recovery-11)] with the refusal reason `saved semantic candidate is invalid` in [[playbook-runtime-77](../packages/playbook-runtime.md#playbook-runtime-77)].
2. [x] **Check live outcomes before delivery.** Implement guard selection on the reconciled event without executing actions or binding a question. Exercise the single durable correction, readings with no outcome, actual transition evidence and unaffected unmarked arms [[playbook-runtime-78](../packages/playbook-runtime.md#playbook-runtime-78)] [[playbook-runtime-82](../packages/playbook-runtime.md#playbook-runtime-82)]. Update the reading instructions and continuation tests [[call-continuation-8](../packages/call-continuation.md#call-continuation-8)].
3. [x] **Apply admission on recovery.** Cover fresh and retained assessments, saved player output, reconciliation and checkpoint return at the reconstructed invocation [[recovery-11](../packages/recovery.md#recovery-11)] [[playbook-runtime-80](../packages/playbook-runtime.md#playbook-runtime-80)]. Preserve receipts, fences and the correction budget across rejection and restart.
4. [x] **Explain genuine stops.** Implement the result-phase instructions, deterministic shell report and later diagnosis [[playbook-captain-103](../packages/playbook-captain.md#playbook-captain-103)] [[troubleshooting-13](../packages/troubleshooting.md#troubleshooting-13)]. Test direct and nested causes, model and fallback replies, evidence attribution and available actions. Reuse [DR-117](../decisions/117-close-a-delivered-run.md) for delivery reporting and closure.
5. [ ] **Make regeneration preserve delivery evidence.** Reproduce the documented PR compilation limits in scratch. Resolve generation gaps in the repository's maintained inputs and pipeline, including the declarations required by [[playbook-1](../packages/playbook.md#playbook-1)] and [[delivered-runs-6](../packages/delivered-runs.md#delivered-runs-6)]. Exercise the generation path with the candidate definitions, catalog and runtime. Preserve compiler checks and the public workflow contracts.
6. [ ] **Compile the corrected PR workflow.** Update `reference/sdlc/pr.md` and regenerate the complete linked workflow. Implement entry, continuation, publication and diagnosis [[playbook-44](../packages/playbook.md#playbook-44)] [[playbook-46](../packages/playbook.md#playbook-46)], both waits, repair publication, merge and confirmation-only routing [[playbook-45](../packages/playbook.md#playbook-45)] [[playbook-70](../packages/playbook.md#playbook-70)] [[playbook-47](../packages/playbook.md#playbook-47)]. Update artifact conformance and opening tests together. Preserve caller independence under [DR-118](../decisions/118-review-at-the-round-bound.md).
7. [ ] **Prove the composed paths.** Complete the direct and nested scripted matrix [[playbook-71](../packages/playbook.md#playbook-71)]. Exercise repair races, interrupted waits, loss of acknowledgement, delivery relay, restored reports and successful closure after a later fault [[delivered-runs-7](../packages/delivered-runs.md#delivered-runs-7)] [[delivered-runs-8](../packages/delivered-runs.md#delivered-runs-8)].
8. [ ] **Verify the corrected 21.0.0 pack.** Keep the version unchanged. Update `CHANGELOG.md` and `docs/releases/21.0.0-preparation.md`, distinguishing earlier artifacts, fresh evidence and checks still to repeat. Run all Verification on the intended tree and record results and the pack digest in the commit.

Independent REVIEW of the full change, Boss acceptance, PR delivery with auto-merge and release qualification remain separate milestones.
Before pushing, run `npm run prepush` [[release-42](../packages/release.md#release-42)] and name the corrected-pack reruns in the PR description.

## Verification

- Run `spex lint` and `node_modules/.bin/vitest run src/cross-references.test.ts`. Check the three task 1 corrections against their cited items and final integration cases.
- For each affected workflow, compare the final inputs and shipped GEARS, FSM and linked files with the hashes from its successful pipeline run. Rebuild on drift. Run `node scripts/check-slc-source-gears.mjs "reference/sdlc/$id.md" "reference/sdlc/$id.playbook/$id.gears.md"`. A failed stage or manual reconciliation cannot qualify the pack.
- Run `pnpm test` with the lockfile dependencies. Use real Git worktrees, the shipped workflows, scripted players and a scripted Git host under [[release-43](../packages/release.md#release-43)]. Exercise new publication, up-to-date reuse, registering, running, passed and failed checks, prior or intervening merge, closed unmerged PRs and a Coder who already acted. Vary wording independently of host state. Assert destinations, exact heads, progress and absence of duplicate writes.
- Exercise enabled, unavailable, refused, pending and withdrawn auto-merge, compatible queues and repaired heads. Verify pending acceptance survives transient read failures, the six-read bound, late required failures and exact merge precedence. Verify the recovery and reporting matrices in tasks 2–4, including an attributed PR and commits, no publication inferred from a local commit, and one durable close without repeating work.
- With intended outputs staged, run `pnpm build`, `git diff --exit-code -- '*.js' '*.d.ts'` and `git ls-files --others --exclude-standard -- '*.js' '*.d.ts'`. Require no drift or untracked outputs. Run `pnpm check:links`, `bash scripts/check-spdx.sh`, `git diff --cached --check` and `pnpm smoke:release`. Run `npm pack --pack-destination "$scratch"`, record the tarball's SHA-256 and compare its affected shipped files with the verified tree.
- Check both release records name the corrected-pack reruns, including the scripted suites, build drift, smoke, installed 20.0.0 job upgrades, CI and artifact policy, live acceptance, manual terminal checks, managed installation and paired CLI/SDK qualification [[release-10](../packages/release.md#release-10)] [[release-46](../packages/release.md#release-46)] [[release-36](../packages/release.md#release-36)].
