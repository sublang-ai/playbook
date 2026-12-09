<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-125: End-to-end delivery through DEV

## Status

Implemented (2026-12-08).
The composed test confirmed the merge of the reviewed repair and preserved the untracked IDE file.
Installed no-remote DEV acceptance passed with a one-task IR, a recorded check result and a verified reviewed HEAD.
DECIDE recorded the design in `b534e2e5c4c89302a8d8e9d9d93929f3732f109b`; its evaluated revision is `6b3c6265be9eff72afac6315357eb071035a4ddb`.

## Intent

Implement [DR-116](../decisions/116-end-to-end-development.md) so Boss can give DEV a goal and audit the verified change that reaches the default branch.
Boss authorizes edits to `reference/sdlc`.
After implementation and its independent REVIEW, deliver this change to `sublang-ai/playbook` through a PR and merge it when its checks pass, without a release or tag.

## Deliverables

- [x] Shared Git preparation for fresh and unborn worktrees, with recoverable failures and preservation of Boss's existing files and index.
- [x] Manifest-declared entry for directly invoked and nested workflows across CLI and embedding hosts, including modules supplied by path.
- [x] An IR for every DEV implementation, passing Verification evidence for the exact delivered revision, and one CODE review after all implementation commits.
- [x] Default PR delivery from BRANCH through confirmed merge, including CI repairs, with local delivery when Boss requests it or the repository has no remote.
- [x] Maintained sources, compiled artifacts, public contracts, user documentation and integration tests agree with the evaluated specs.

## Tasks

Each task is one implementation commit.
For each workflow change, update its source, GEARS, FSM, linked runtime and affected registry together, regenerate the shipping siblings, and update its conformance tests.
Resolve any spec discrepancy in the owning task before completing it.

1. [x] **Prepare the Git worktree.** Implement `new-work` and `existing-work` in `reference/sdlc/code.playbook/bin/repository-effects.js` and expose them through the host-capabilities facade and its types. Test real empty-root creation, existing-HEAD checks, byte-identical files and index, partial failure, cancellation and competing processes at overlapping paths. Cover the packed public surface. [[playbook-cli-110](../packages/playbook-cli.md#playbook-cli-110)] [[playbook-cli-112](../packages/playbook-cli.md#playbook-cli-112)]
2. [x] **Enter at the saved player step.** Add the optional preparation hook to the shared runtime before its first player baseline. Wire the typed failure through settlement, rendering and restore, and align the shipped linker contract in `slc/link.md`. Test a zero-exchange retry with the original prompt, continuation of a started call, and absence of a player effect or replay of predecessor work on preparation failure. [[playbook-runtime-9](../packages/playbook-runtime.md#playbook-runtime-9)] [[playbook-runtime-96](../packages/playbook-runtime.md#playbook-runtime-96)] [[recovery-3](../packages/recovery.md#recovery-3)]
3. [x] **Bind the loaded registry.** Capture and validate the entry map in the launcher and Captain shell, declare the five packaged states, and bind the lease-owned operation and setup-status reporting in the shared session host. Exercise both front ends, direct and nested calls, path-supplied modules and reopen. Cover the unaffected planning, proposal and inspection states, unavailable preparation, and loss of lease. Update the embedding guide. [[playbook-captain-5](../packages/playbook-captain.md#playbook-captain-5)] [[playbook-cli-113](../packages/playbook-cli.md#playbook-cli-113)]
4. [x] **Branch with Boss's changes present.** Update BRANCH to confirm the destination, read a named issue and its comments, and create the delivery branch at the original HEAD with staged, unstaged and untracked changes preserved. Test direct and nested success, ambiguity and refusal. [[playbook-43](../packages/playbook.md#playbook-43)] [[playbook-50](../packages/playbook.md#playbook-50)]
5. [x] **Verify CODE's implementation.** Support DEV's instruction to create or continue an IR even for one task, preserving standalone CODE's direct path. Execute and fix the named checks against the intended committed inputs, record results in the final implementation commit and hand them to REVIEW. Cover task-required use of Boss's existing changes and a path-specific question when scope is unresolved. Exercise multiple phase commits before the single review and verification carried into a CI repair. [[playbook-20](../packages/playbook.md#playbook-20)] [[playbook-63](../packages/playbook.md#playbook-63)]
6. [x] **Verify the reviewed revision.** Update REVIEW to resolve the committed scope, ask when it is ambiguous, and retain or refresh each required result according to the inputs a review fix changed. Drive real commits and runnable checks through CODE and REVIEW, including a stale result, an unrelated local edit and a fix advancing the final evaluated OID. Preserve DECIDE's independent design review. [[playbook-21](../packages/playbook.md#playbook-21)] [[playbook-35](../packages/playbook.md#playbook-35)] [[playbook-64](../packages/playbook.md#playbook-64)]
7. [x] **Publish and check the reviewed head.** Update PR opening and check waits to establish review and verification for the exact revision, resolve the merge policy before pushing, and retain the confirmed PR identities and receipt-owned head. Test direct entry and DEV-supplied values, opening or reusing a PR from a dirty tree, conflicting targets or methods, outstanding required checks and stale GitHub observations. [[playbook-44](../packages/playbook.md#playbook-44)] [[playbook-45](../packages/playbook.md#playbook-45)] [[playbook-49](../packages/playbook.md#playbook-49)]
8. [x] **Repair failed checks.** Implement governed diagnosis and CODE repair with the original IR and verification evidence. Preserve the wait allowance across restore, stop on a blocker or exhausted remedy, and publish only the newly reviewed descendant with remote confirmation. Test successive distinct failures and interrupted publication. Update PR terminal types, the public `slc/workflow-contracts.json` catalog, historical result compatibility, and compiler coverage for both authored waits. [[playbook-46](../packages/playbook.md#playbook-46)] [[playbook-48](../packages/playbook.md#playbook-48)] [[compiler-results-21](../packages/compiler-results.md#compiler-results-21)]
9. [x] **Confirm merge and update locally.** Implement PR's merge and cleanup scripts for the checked head and permitted method. Exercise queue acceptance, interrupted or already-completed merge, and checkout or cleanup blocked by local work. Assert the exact terminal outputs and preserve branches that are still needed. [[playbook-47](../packages/playbook.md#playbook-47)] [[playbook-51](../packages/playbook.md#playbook-51)]
10. [x] **Make verified delivery the DEV default.** Update the six-outcome Analyst prompt, registry intent and nested calls. Carry the destination and canonical child results through BRANCH, optional DECIDE, CODE and PR. Exercise both local exceptions, issue-less delivery, and the single question when destination, authorization or commit scope is unresolved. Update the README, CLI guide and unreleased changelog. [[playbook-38](../packages/playbook.md#playbook-38)] [[playbook-52](../packages/playbook.md#playbook-52)]
11. [x] **Prove the composed workflow.** Drive an issue-less request through the packaged workflows using real Git and controlled GitHub responses. Fail a check, repair it, and confirm merge of the green repaired head with unrelated IDE files preserved. Update the installed no-remote DEV acceptance fixture to prove its IR, executed check and reviewed HEAD. Check the affected specs, map and artifacts for agreement, run the Verification below, and record the commands and results in the final CODE commit. [[playbook-40](../packages/playbook.md#playbook-40)] [[release-25](../packages/release.md#release-25)]

## Verification

- Run `pnpm test` with lockfile-resolved dependencies. The host and workflow suites must exercise the entry, routing, verification, repair and merge cases above, including one review after the last CODE phase and a review fix that invalidates earlier evidence.
- For each changed workflow source, run `node scripts/check-slc-source-gears.mjs reference/sdlc/<id>.md reference/sdlc/<id>.playbook/<id>.gears.md`, substituting the workflow id. Run `pnpm build` and confirm the emitted shipping files match the implementation to be committed, including the tracked JavaScript and declaration parity check in `.github/workflows/ci.yml`.
- Run `pnpm exec vitest run --config vitest.acceptance.config.ts acceptance/playbook-live.acceptance.test.ts -t 'runs /dev headlessly'` with the live fixture's configured adapters. Require the selected case to execute and pass against the installed package.
- Run `pnpm check:links`, `bash scripts/check-spdx.sh` and `npm run prepush`. Record passing evidence for the implementation revision and rerun checks affected by later fixes under [[playbook-64](../packages/playbook.md#playbook-64)].
